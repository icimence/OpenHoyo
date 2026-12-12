//! Passport 登录接口（对应原版 PassportClient / HoyoPlayPassportClient）。

use crate::constants::{self, Salts};
use crate::http::{self, Devices, DsSpec, Profile, RequestSpec};
use crate::models::{
    LTokenData, LoginResult, MobileCaptchaData, QrLogin, QrLoginResult, TokenExchangeResult,
    UidCookieToken,
};
use crate::response::{unwrap_envelope, ApiError, ApiResult};
use crate::store::UserRecord;
use base64::Engine;
use rand::rngs::OsRng;
use rsa::pkcs1v15::Pkcs1v15Encrypt;
use rsa::pkcs8::DecodePublicKey;
use rsa::RsaPublicKey;
use serde::Serialize;
use serde_json::json;

/// RSA 加密手机号等敏感字段（PKCS1v15，与原版 PassportClient.Encrypt 一致）
pub fn rsa_encrypt_cn(source: &str) -> ApiResult<String> {
    let key = RsaPublicKey::from_public_key_pem(constants::CN_PASSPORT_RSA_PUBLIC_KEY)
        .map_err(|e| ApiError::transport(format!("RSA 公钥加载失败: {e}")))?;
    let mut rng = OsRng;
    let cipher = key
        .encrypt(&mut rng, Pkcs1v15Encrypt, source.as_bytes())
        .map_err(|e| ApiError::transport(format!("RSA 加密失败: {e}")))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(cipher))
}

/// 生成二维码登录（对应 CreateQrLoginAsync，XRpc5 伪装 HoyoPlay 启动器）
pub async fn create_qr_login(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
) -> ApiResult<QrLogin> {
    let spec = RequestSpec::post(constants::url_create_qr_login(), Profile::XRpc5, json!({}))
        .with_device_id(devices.id53.clone());
    let resp = http::request::<QrLogin>(client, salts, devices, spec).await?;
    unwrap_envelope(resp.envelope, "createQRLogin")
}

/// 轮询二维码状态（对应 QueryQrLoginStatusAsync）
pub async fn query_qr_login_status(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    ticket: &str,
) -> ApiResult<QrLoginResult> {
    let spec = RequestSpec::post(
        constants::url_query_qr_login_status(),
        Profile::XRpc5,
        json!({ "ticket": ticket }),
    )
    .with_device_id(devices.id53.clone());
    let resp = http::request::<QrLoginResult>(client, salts, devices, spec).await?;
    // -3501: 二维码过期
    if resp.envelope.retcode == -3501 {
        return Ok(QrLoginResult {
            status: "Expired".into(),
            tokens: vec![],
            user_info: None,
        });
    }
    unwrap_envelope(resp.envelope, "queryQRLoginStatus")
}

/// 发送登录短信验证码（对应 CreateLoginCaptchaAsync，带 DS Gen2 PROD 签名）。
/// 触发极验风控时返回 Risk（含滑块参数），由前端完成人机验证后带 aigis 重发。
pub async fn create_login_captcha(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    mobile: &str,
    aigis: Option<&str>,
) -> ApiResult<CaptchaStep> {
    let data = json!({
        "area_code": rsa_encrypt_cn("+86")?,
        "mobile": rsa_encrypt_cn(mobile)?,
    });
    let mut spec = RequestSpec::post(constants::url_create_login_captcha(), Profile::XRpc2, data)
        .with_ds(DsSpec::Gen2 {
            salt: constants::SALT_CN_PROD.to_string(),
            include_chars: true,
            is_prod_body: false,
        });
    if let Some(a) = aigis {
        log::info!("[passport] createLoginCaptcha 携带人机验证结果重试");
        spec = spec.with_aigis(a);
    }
    let resp = http::request::<MobileCaptchaData>(client, salts, devices, spec).await?;

    if resp.envelope.retcode != 0 {
        if let Some(risk) = parse_aigis_risk(resp.aigis.as_deref()) {
            log::info!(
                "[passport] 发送验证码触发极验风控（gt={}…），等待前端人机验证",
                &risk.gt[..risk.gt.len().min(8)]
            );
            return Ok(CaptchaStep::Risk(risk));
        }
    }

    let data = unwrap_envelope(resp.envelope, "createLoginCaptcha")?;
    Ok(CaptchaStep::Sent(data))
}

/// 短信验证码登录（对应 LoginByMobileCaptchaAsync）。风控处理同上。
pub async fn login_by_mobile_captcha(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    mobile: &str,
    captcha: &str,
    action_type: &str,
    aigis: Option<&str>,
) -> ApiResult<CaptchaLoginStep> {
    let data = json!({
        "area_code": rsa_encrypt_cn("+86")?,
        "action_type": action_type,
        "captcha": captcha,
        "mobile": rsa_encrypt_cn(mobile)?,
    });
    let mut spec = RequestSpec::post(
        constants::url_login_by_mobile_captcha(),
        Profile::XRpc2,
        data,
    )
    .with_ds(DsSpec::Gen2 {
        salt: constants::SALT_CN_PROD.to_string(),
        include_chars: true,
        is_prod_body: false,
    });
    if let Some(a) = aigis {
        log::info!("[passport] loginByMobileCaptcha 携带人机验证结果重试");
        spec = spec.with_aigis(a);
    }
    let resp = http::request::<LoginResult>(client, salts, devices, spec).await?;
    if resp.envelope.retcode != 0 {
        if let Some(risk) = parse_aigis_risk(resp.aigis.as_deref()) {
            log::info!("[passport] 验证码登录触发极验风控，等待前端人机验证");
            return Ok(CaptchaLoginStep::Risk(risk));
        }
    }
    let result = unwrap_envelope(resp.envelope, "loginByMobileCaptcha")?;
    Ok(CaptchaLoginStep::Ok(result))
}

/// 极验风控参数：由前端加载极验滑块，完成后组 aigis 头重发请求
#[derive(Debug, Clone, Serialize)]
pub struct CaptchaRisk {
    /// 风控会话 ID，回传 aigis 头的第一段
    pub session_id: String,
    /// 极验 GT3 参数
    pub gt: String,
    /// 极验 GT3 参数
    pub challenge: String,
}

pub enum CaptchaStep {
    Sent(MobileCaptchaData),
    Risk(CaptchaRisk),
}

pub enum CaptchaLoginStep {
    Ok(LoginResult),
    Risk(CaptchaRisk),
}

/// 解析风控响应头 X-Rpc-Aigis：
/// `{"session_id":"...","mmt_type":1,"data":"{\"gt\":\"...\",\"challenge\":\"...\",...}"}`
/// （data 是字符串化的 JSON）
fn parse_aigis_risk(raw: Option<&str>) -> Option<CaptchaRisk> {
    let raw = raw?;
    #[derive(serde::Deserialize)]
    struct AigisSession {
        session_id: String,
        #[serde(default)]
        #[allow(dead_code)]
        mmt_type: i32,
        data: String,
    }
    #[derive(serde::Deserialize)]
    struct GeetestVerification {
        gt: String,
        challenge: String,
    }
    let session: AigisSession = serde_json::from_str(raw).ok()?;
    let geetest: GeetestVerification = serde_json::from_str(&session.data).ok()?;
    if geetest.gt.is_empty() || geetest.challenge.is_empty() {
        return None;
    }
    Some(CaptchaRisk {
        session_id: session.session_id,
        gt: geetest.gt,
        challenge: geetest.challenge,
    })
}

/// 换票目标类型（ma-cn-session/app/exchange 的 dst_token_type）
const DST_LTOKEN: i32 = 2;
const DST_COOKIE_TOKEN: i32 = 4;

/// 国服：用 SToken 向 ma-cn-session/app/exchange 换取 LToken / CookieToken（换到的都是 v2 票据）。
///
/// 请求不带 Cookie，SToken 放在请求体里；DS 为 Gen2 + PROD salt（数值 r），与官方 passport SDK 一致。
fn exchange_spec(user: &UserRecord, dst_token_type: i32) -> ApiResult<RequestSpec> {
    let stoken = user
        .stoken
        .get(crate::cookie::STOKEN)
        .filter(|t| !t.is_empty())
        .ok_or_else(|| ApiError::retcode(-3, "缺少 stoken"))?;
    // v2 SToken 必须与 mid 一起使用：取 SToken Cookie 里的 mid，缺失时退回账号记录上的 mid
    let mid = match user.stoken.get(crate::cookie::MID).filter(|m| !m.is_empty()) {
        Some(mid) => mid,
        None if !user.mid.is_empty() => &user.mid,
        None => {
            return Err(ApiError::retcode(
                -3,
                "缺少 mid：v2 SToken 必须与 mid 一起使用，请重新登录",
            ))
        }
    };

    let data = json!({
        "dst_token_type": dst_token_type,
        "mid": mid,
        "src_token": { "token_type": 1, "token": stoken },
    });
    let mut spec = RequestSpec::post(constants::URL_EXCHANGE_TOKEN, Profile::XRpc2, data)
        .with_ds(DsSpec::Gen2 {
            salt: constants::SALT_CN_PROD.to_string(),
            include_chars: false,
            is_prod_body: false,
        })
        .with_header("x-rpc-sdk_version", constants::CN_PASSPORT_SDK_VERSION)
        .with_header("x-rpc-account_version", constants::CN_PASSPORT_SDK_VERSION);
    if let Some(fp) = user.fingerprint.as_deref().filter(|f| !f.is_empty()) {
        spec = spec.with_device_fp(fp);
    }
    Ok(spec)
}

/// 发起一次换票并取出票据
async fn exchange_token(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
    dst_token_type: i32,
) -> ApiResult<String> {
    let name = if dst_token_type == DST_LTOKEN {
        "LToken"
    } else {
        "CookieToken"
    };
    let spec = exchange_spec(user, dst_token_type)?;
    let resp = http::request::<TokenExchangeResult>(client, salts, devices, spec).await?;
    let data = unwrap_envelope(resp.envelope, "exchange")?;
    let token = data
        .token
        .filter(|t| !t.token.is_empty())
        .ok_or_else(|| ApiError::empty_data("exchange.token"))?;
    log::info!(
        "[passport] 换票成功：{name}（{}，有效期 {} 秒）",
        if token.token.starts_with("v2_") { "v2" } else { "v1" },
        data.expire_in_seconds
    );
    Ok(token.token)
}

/// 用 SToken 换取 cookie_token（对应 GetCookieAccountInfoBySTokenAsync）。
/// 国服走 exchange（旧的 getCookieAccountInfoBySToken 已停用，返回 -464）；
/// 国际服仍为 POST {stoken, uid}。
pub async fn get_cookie_token_by_stoken(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
) -> ApiResult<UidCookieToken> {
    if !user.is_oversea {
        let cookie_token = exchange_token(client, salts, devices, user, DST_COOKIE_TOKEN).await?;
        return Ok(UidCookieToken {
            uid: user.aid.clone(),
            cookie_token,
        });
    }
    let stoken = user
        .stoken
        .get(crate::cookie::STOKEN)
        .ok_or_else(|| ApiError::retcode(-3, "缺少 stoken"))?;
    let data = json!({ "stoken": stoken, "uid": user.aid });
    let spec = RequestSpec::post(
        constants::URL_OS_COOKIE_TOKEN_BY_STOKEN,
        Profile::XRpc3,
        data,
    )
    .with_cookie(user.stoken());
    let resp = http::request::<UidCookieToken>(client, salts, devices, spec).await?;
    unwrap_envelope(resp.envelope, "getCookieAccountInfoBySToken")
}

/// 用 SToken 换取 ltoken（对应 GetLTokenBySTokenAsync）。
/// 国服走 exchange（旧的 getLTokenBySToken 已停用，返回 1002）；国际服仍为 POST {stoken, uid}。
pub async fn get_ltoken_by_stoken(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    user: &UserRecord,
) -> ApiResult<LTokenData> {
    if !user.is_oversea {
        let ltoken = exchange_token(client, salts, devices, user, DST_LTOKEN).await?;
        return Ok(LTokenData { ltoken });
    }
    let stoken = user
        .stoken
        .get(crate::cookie::STOKEN)
        .ok_or_else(|| ApiError::retcode(-3, "缺少 stoken"))?;
    let data = json!({ "stoken": stoken, "uid": user.aid });
    let spec = RequestSpec::post(
        constants::URL_OS_LTOKEN_BY_STOKEN,
        Profile::XRpc3,
        data,
    )
    .with_cookie(user.stoken());
    let resp = http::request::<LTokenData>(client, salts, devices, spec).await?;
    unwrap_envelope(resp.envelope, "getLTokenBySToken")
}

#[cfg(test)]
mod tests {
    use super::{exchange_spec, parse_aigis_risk, DST_COOKIE_TOKEN, DST_LTOKEN};
    use crate::constants::{Salts, SALT_CN_PROD};
    use crate::http::{self, Devices};
    use crate::models::TokenExchangeResult;
    use crate::store::UserRecord;
    use serde_json::json;

    fn test_user(mid: &str) -> UserRecord {
        let mut stoken = crate::cookie::Cookie::new();
        stoken.insert(crate::cookie::STUID, "100");
        if !mid.is_empty() {
            stoken.insert(crate::cookie::MID, mid);
        }
        stoken.insert(crate::cookie::STOKEN, "v2_test_token");
        UserRecord {
            id: 1,
            aid: "100".into(),
            mid: mid.into(),
            is_oversea: false,
            stoken,
            ltoken: None,
            cookie_token: None,
            fingerprint: None,
            cookie_token_updated_at: 0,
            fingerprint_updated_at: 0,
            nickname: None,
            uid: None,
            avatar: None,
            game_roles: vec![],
        }
    }

    /// 换票请求：SToken 只放请求体（不带 Cookie），字段与官方 passport SDK 一致；
    /// DS 签的就是实际发出的请求体；SDK 版本头只出现一次且为覆盖后的值
    #[test]
    fn exchange_request_carries_the_stoken_in_the_signed_body() {
        let spec = exchange_spec(&test_user("mid_x"), DST_COOKIE_TOKEN).unwrap();
        let body = spec.query_body.clone().unwrap();
        assert_eq!(body["dst_token_type"], DST_COOKIE_TOKEN);
        assert_eq!(body["mid"], "mid_x");
        assert_eq!(body["src_token"], json!({ "token_type": 1, "token": "v2_test_token" }));
        assert!(spec.cookie.is_none(), "换票不带 Cookie");

        let request = http::build(
            &reqwest::Client::new(),
            &Salts::default(),
            &Devices::new(),
            spec,
        )
        .unwrap()
        .build()
        .unwrap();
        let headers = request.headers();
        assert_eq!(headers.get_all("x-rpc-sdk_version").iter().count(), 1);
        assert_eq!(headers.get("x-rpc-sdk_version").unwrap(), "2.44.0");
        assert_eq!(headers.get("x-rpc-account_version").unwrap(), "2.44.0");
        assert!(headers.get(reqwest::header::COOKIE).is_none());

        let sent = request.body().and_then(|b| b.as_bytes()).unwrap();
        let (t, r, sign) = {
            let parts: Vec<&str> = headers
                .get("DS")
                .and_then(|v| v.to_str().ok())
                .unwrap()
                .split(',')
                .collect();
            (parts[0], parts[1], parts[2])
        };
        let expected = crate::ds::md5_hex(&format!(
            "salt={SALT_CN_PROD}&t={t}&r={r}&b={}&q=",
            String::from_utf8(sent.to_vec()).unwrap()
        ));
        assert_eq!(sign, expected);
    }

    /// 目标类型：2 = LToken，4 = CookieToken
    #[test]
    fn exchange_targets_ltoken_and_cookie_token() {
        assert_eq!(
            exchange_spec(&test_user("mid_x"), DST_LTOKEN).unwrap().query_body.unwrap()["dst_token_type"],
            2
        );
        assert_eq!(DST_COOKIE_TOKEN, 4);
    }

    /// v2 SToken 必须带 mid：缺 mid 的记录直接报错，不发出必然失败的请求
    #[test]
    fn exchange_requires_mid() {
        let err = exchange_spec(&test_user(""), DST_LTOKEN)
            .err()
            .expect("缺 mid 应直接报错");
        assert_eq!(err.code, -3);
        assert!(err.message.contains("mid"), "{}", err.message);
    }

    /// 换票响应：票据在 data.token 里，有效期可能以字符串返回
    #[test]
    fn parses_exchange_result() {
        let data: TokenExchangeResult = serde_json::from_value(json!({
            "token": { "token_type": 4, "token": "v2_abc" },
            "user_info": { "aid": "100", "mid": "mid_x" },
            "expire_in_seconds": "2592000"
        }))
        .unwrap();
        assert_eq!(data.token.unwrap().token, "v2_abc");
        assert_eq!(data.expire_in_seconds, 2592000);
    }

    /// 风控响应头样例（格式对应原版 AigisSession/GeetestVerification，data 为字符串化 JSON）
    #[test]
    fn parses_aigis_risk_header() {
        let raw = r#"{"session_id":"0cb5abf3-56f1-4f8f-a1aa-0d5a5c9a5a2b","mmt_type":1,"data":"{\"success\":1,\"gt\":\"549cc6b0d8e0a1f4e6e8d4b0e4e6f4e4\",\"challenge\":\"c7e0d4b8a1c8e4f2a9d3e0f4c6d2a8e6\",\"new_captcha\":1}"}"#;
        let risk = parse_aigis_risk(Some(raw)).expect("应解析出风控参数");
        assert_eq!(risk.session_id, "0cb5abf3-56f1-4f8f-a1aa-0d5a5c9a5a2b");
        assert_eq!(risk.gt, "549cc6b0d8e0a1f4e6e8d4b0e4e6f4e4");
        assert_eq!(risk.challenge, "c7e0d4b8a1c8e4f2a9d3e0f4c6d2a8e6");
    }

    #[test]
    fn rejects_non_risk_aigis() {
        assert!(parse_aigis_risk(None).is_none());
        // 空风控参数（未触发）
        assert!(parse_aigis_risk(Some(
            r#"{"session_id":"x","data":"{\"gt\":\"\",\"challenge\":\"\"}"}"#
        ))
        .is_none());
        // 非 JSON
        assert!(parse_aigis_risk(Some("garbage")).is_none());
    }
}
