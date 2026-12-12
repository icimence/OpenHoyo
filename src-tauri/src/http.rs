//! HTTP 层：封装各客户端伪装头（对应原版 HttpClientConfiguration XRpc2/3/5/6 + Default）、
//! Cookie 注入、DS 签名与响应信封解析。

use crate::constants::{self, Salts};
use crate::ds::{self, DsBody};
use crate::response::{ApiError, ApiResult, Envelope};
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::time::Duration;

/// 请求头伪装档位
#[derive(Debug, Clone, Copy)]
pub enum Profile {
    /// 公开更新资源：不附带米游社身份、设备或签名请求头。
    Public,
    /// 米游社登录客户端（XRpc2，client_type=2）
    XRpc2,
    /// 米游社 App 通用（XRpc：client_type=5，takumi 接口如 genAuthKey）
    XRpc,
    /// 国内 HoyoPlay 启动器（XRpc5，二维码登录用）
    XRpc5,
    /// HoYoLAB App（XRpc3）
    XRpc3,
    /// 国际 HoyoPlay（XRpc6，预留给国际服密码/三方登录）
    #[allow(dead_code)]
    XRpc6,
    /// 通用（takumi/bbs 接口，仅 UA + Accept）
    Bbs,
}

/// 设备标识：进程生命周期内保持不变（对应原版 HoyolabOptions.DeviceId36/53）
#[derive(Debug, Clone)]
pub struct Devices {
    pub id36: String,
    pub id53: String,
}

impl Devices {
    pub fn new() -> Self {
        Self {
            id36: uuid::Uuid::new_v4().to_string(),
            id53: crate::random::lower_alnum(53),
        }
    }

    /// 复用持久化的 device_id36（保持与已绑定指纹一致）
    pub fn with_id36(id36: String) -> Self {
        Self {
            id36,
            id53: crate::random::lower_alnum(53),
        }
    }
}

/// DS 签名规格
pub enum DsSpec {
    /// Gen1 + 指定 salt（如 K2）
    Gen1 { salt: String, include_chars: bool },
    /// Gen2 + 指定 salt（如 PROD）
    Gen2 {
        salt: String,
        include_chars: bool,
        is_prod_body: bool,
    },
}

pub struct RequestSpec {
    pub url: String,
    pub profile: Profile,
    pub method: reqwest::Method,
    pub query_body: Option<Value>,
    pub cookie: Option<String>,
    pub device_fp: Option<String>,
    pub referer: Option<&'static str>,
    pub ds: Option<DsSpec>,
    /// 覆盖默认 device_id 头（二维码登录显式传 id53）
    pub device_id_override: Option<String>,
    /// 风控会话头 x-rpc-aigis 的值（人机验证通过后回传）
    pub aigis: Option<String>,
    /// 额外请求头
    pub extra_headers: Vec<(String, String)>,
    pub response_format: ResponseFormat,
    pub timeout: Duration,
}

#[derive(Clone, Copy)]
pub enum ResponseFormat {
    Envelope,
    Json,
    Text,
}

impl RequestSpec {
    pub fn get(url: impl Into<String>, profile: Profile) -> Self {
        Self {
            url: url.into(),
            profile,
            method: reqwest::Method::GET,
            query_body: None,
            cookie: None,
            device_fp: None,
            referer: None,
            ds: None,
            device_id_override: None,
            aigis: None,
            extra_headers: Vec::new(),
            response_format: ResponseFormat::Envelope,
            timeout: Duration::from_secs(20),
        }
    }

    pub fn post(url: impl Into<String>, profile: Profile, body: Value) -> Self {
        Self {
            url: url.into(),
            profile,
            method: reqwest::Method::POST,
            query_body: Some(body),
            cookie: None,
            device_fp: None,
            referer: None,
            ds: None,
            device_id_override: None,
            aigis: None,
            extra_headers: Vec::new(),
            response_format: ResponseFormat::Envelope,
            timeout: Duration::from_secs(20),
        }
    }

    pub fn public_get(url: impl Into<String>, format: ResponseFormat) -> Self {
        let mut spec = Self::get(url, Profile::Public);
        spec.response_format = format;
        spec.timeout = Duration::from_secs(4);
        spec
    }

    pub fn with_cookie(mut self, cookie: &crate::cookie::Cookie) -> Self {
        self.cookie = Some(cookie.to_string());
        self
    }

    /// 直接注入原始 Cookie 串（实时便签等需要拼接多组凭证的场景）
    pub fn with_cookie_raw(mut self, cookie: String) -> Self {
        self.cookie = Some(cookie);
        self
    }

    pub fn with_device_fp(mut self, fp: &str) -> Self {
        self.device_fp = Some(fp.to_string());
        self
    }

    pub fn with_ds(mut self, spec: DsSpec) -> Self {
        self.ds = Some(spec);
        self
    }

    pub fn with_referer(mut self, referer: &'static str) -> Self {
        self.referer = Some(referer);
        self
    }

    pub fn with_device_id(mut self, id: String) -> Self {
        self.device_id_override = Some(id);
        self
    }

    /// 风控会话头 x-rpc-aigis：替换 XRpc2 档位的空默认值，保证该头只有一个值
    pub fn with_aigis(mut self, aigis: &str) -> Self {
        self.aigis = Some(aigis.to_string());
        self
    }

    pub fn with_header(mut self, key: &str, value: impl Into<String>) -> Self {
        self.extra_headers.push((key.to_string(), value.into()));
        self
    }
}

/// 带额外响应头信息的响应
pub struct HoyoResponse<T> {
    pub envelope: Envelope<T>,
    /// 响应头 X-Rpc-Aigis（触发极验风控时非空）
    pub aigis: Option<String>,
}

pub async fn request<T: DeserializeOwned>(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    spec: RequestSpec,
) -> ApiResult<HoyoResponse<T>> {
    // 请求追踪：query 中可能含 authkey/stoken 等凭证，日志只保留路径
    let started = std::time::Instant::now();
    let url_path = spec.url.split('?').next().unwrap_or(&spec.url).to_string();
    let method = spec.method.clone();
    let response_format = spec.response_format;
    log::info!("[http] {} {}", method, url_path);

    let req = build(client, salts, devices, spec);

    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            let e = e.without_url();
            log::warn!("[http] {} {} → 网络错误: {e}", method, url_path);
            return Err(ApiError::transport(e.to_string()));
        }
    };
    let aigis = resp
        .headers()
        .get("X-Rpc-Aigis")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let status = resp.status();
    let bytes = match resp.bytes().await {
        Ok(b) => b,
        Err(e) => {
            let e = e.without_url();
            log::warn!(
                "[http] {} {} → 读取响应失败: HTTP {status}, {e}",
                method,
                url_path
            );
            return Err(ApiError::transport(format!("HTTP {status}, {e}")));
        }
    };
    let envelope: Envelope<T> = match decode_response(response_format, status, &bytes) {
        Ok(e) => e,
        Err(e) => {
            log::warn!(
                "[http] {} {} → 响应解析失败: HTTP {status}, {e}",
                method,
                url_path
            );
            return Err(ApiError::transport(format!(
                "HTTP {status}, 响应解析失败: {e}"
            )));
        }
    };

    if envelope.retcode == 0 {
        log::info!(
            "[http] {} {} → OK（{}ms）",
            method,
            url_path,
            started.elapsed().as_millis()
        );
    } else {
        log::warn!(
            "[http] {} {} → retcode={} {}（{}ms）",
            method,
            url_path,
            envelope.retcode,
            envelope.message,
            started.elapsed().as_millis()
        );
    }

    Ok(HoyoResponse { envelope, aigis })
}

/// 组装请求（伪装头、Cookie、DS、风控会话），不含发送与解析
fn build(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    spec: RequestSpec,
) -> reqwest::RequestBuilder {
    let body_str = spec
        .query_body
        .as_ref()
        .map(|v| serde_json::to_string(v).unwrap_or_default());

    let mut req = client.request(spec.method, &spec.url).timeout(spec.timeout);

    req = apply_profile(req, spec.profile, salts, devices);
    // x-rpc-aigis 只发一个：有风控会话用会话值，否则为原版的空默认值。
    // reqwest 的 header() 是追加语义，若先加空默认值再追加会话值，会发出两个同名头。
    if let Profile::XRpc2 = spec.profile {
        req = req.header("x-rpc-aigis", spec.aigis.as_deref().unwrap_or(""));
    }

    if let Some(id) = &spec.device_id_override {
        req = req.header("x-rpc-device_id", id);
    }
    if let Some(cookie) = &spec.cookie {
        req = req.header(reqwest::header::COOKIE, cookie);
    }
    if let Some(fp) = &spec.device_fp {
        req = req.header("x-rpc-device_fp", fp);
    }
    if let Some(referer) = spec.referer {
        req = req.header(reqwest::header::REFERER, referer);
    }
    if let Some(ds_spec) = &spec.ds {
        let ds_value = match ds_spec {
            DsSpec::Gen1 {
                salt,
                include_chars,
            } => ds::ds_gen1(salt, *include_chars),
            DsSpec::Gen2 {
                salt,
                include_chars,
                is_prod_body,
            } => ds::ds_gen2(
                salt,
                *include_chars,
                match body_str.as_deref() {
                    Some(b) => DsBody::Raw(b),
                    None => DsBody::None {
                        is_prod: *is_prod_body,
                    },
                },
                ds::query_of(&spec.url),
            ),
        };
        req = req.header("DS", ds_value);
    }

    for (key, value) in &spec.extra_headers {
        req = req.header(key.as_str(), value.as_str());
    }

    if let Some(body) = &body_str {
        req = req
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body.clone());
    }
    req
}

fn decode_response<T: DeserializeOwned>(
    format: ResponseFormat,
    status: reqwest::StatusCode,
    bytes: &[u8],
) -> Result<Envelope<T>, String> {
    match format {
        ResponseFormat::Envelope => serde_json::from_slice(bytes).map_err(|e| e.to_string()),
        ResponseFormat::Json | ResponseFormat::Text => {
            if !status.is_success() {
                return Err(format!("公开资源 HTTP {status}"));
            }
            let data = match format {
                ResponseFormat::Text => {
                    let text = std::str::from_utf8(bytes).map_err(|e| e.to_string())?;
                    serde_json::from_value(Value::String(text.to_string()))
                }
                _ => serde_json::from_slice(bytes),
            }
            .map_err(|e| e.to_string())?;
            Ok(Envelope {
                retcode: 0,
                message: String::new(),
                data: Some(data),
            })
        }
    }
}

fn apply_profile(
    req: reqwest::RequestBuilder,
    profile: Profile,
    salts: &Salts,
    devices: &Devices,
) -> reqwest::RequestBuilder {
    let mut req = req.header(reqwest::header::ACCEPT, "application/json");
    match profile {
        Profile::Public => {
            req = req
                .header(reqwest::header::USER_AGENT, "OpenHoyo-Updater")
                .header(reqwest::header::CACHE_CONTROL, "no-cache");
        }
        Profile::XRpc2 => {
            req = req
                .header(reqwest::header::USER_AGENT, salts.cn_user_agent())
                .header("x-rpc-app_id", constants::APP_ID_BBS)
                .header("x-rpc-app_version", &salts.cn_version)
                .header("x-rpc-client_type", "2")
                .header("x-rpc-device_id", &devices.id36)
                .header("x-rpc-device_name", "")
                .header("x-rpc-game_biz", "bbs_cn")
                .header("x-rpc-sdk_version", "2.16.0");
        }
        Profile::XRpc => {
            req = req
                .header(reqwest::header::USER_AGENT, salts.cn_user_agent())
                .header("x-rpc-app_version", &salts.cn_version)
                .header("x-rpc-client_type", "5")
                .header("x-rpc-device_id", &devices.id36);
        }
        Profile::XRpc5 => {
            req = req
                .header(reqwest::header::USER_AGENT, constants::HOYOPLAY_USER_AGENT)
                .header("x-rpc-app_id", constants::APP_ID_HYP_CN)
                .header("x-rpc-client_type", "3");
        }
        Profile::XRpc3 => {
            req = req
                .header(reqwest::header::USER_AGENT, salts.os_user_agent())
                .header("x-rpc-app_version", &salts.os_version)
                .header("x-rpc-client_type", "5")
                .header("x-rpc-language", "zh-cn")
                .header("x-rpc-device_id", &devices.id36);
        }
        Profile::XRpc6 => {
            req = req
                .header(reqwest::header::USER_AGENT, constants::HOYOPLAY_USER_AGENT)
                .header("x-rpc-app_id", constants::APP_ID_HYP_OS)
                .header("x-rpc-client_type", "3")
                .header("x-rpc-device_id", &devices.id53);
        }
        Profile::Bbs => {
            req = req.header(reqwest::header::USER_AGENT, salts.cn_user_agent());
        }
    }
    req
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_markdown_uses_the_same_tracked_transport() {
        let result: Envelope<String> = decode_response(
            ResponseFormat::Text,
            reqwest::StatusCode::OK,
            "- 更新卡池\n".as_bytes(),
        )
        .unwrap();
        assert_eq!(result.data.as_deref(), Some("- 更新卡池\n"));
    }

    #[test]
    fn public_json_rejects_http_error_even_with_valid_body() {
        let result = decode_response::<Value>(
            ResponseFormat::Json,
            reqwest::StatusCode::NOT_FOUND,
            br#"{"version":"0.1.15","gray":10}"#,
        );
        assert!(result.is_err());
    }

    #[test]
    fn existing_hoyo_envelope_keeps_retcode_and_message() {
        let result: Envelope<Value> = decode_response(
            ResponseFormat::Envelope,
            reqwest::StatusCode::OK,
            br#"{"retcode":10001,"message":"expired","data":null}"#,
        )
        .unwrap();
        assert_eq!(result.retcode, 10001);
        assert_eq!(result.message, "expired");
        assert!(result.data.is_none());
    }

    /// 风控会话头只能有一个值：空默认值与会话值互斥，否则服务端读到的可能是空的那个
    #[test]
    fn risk_session_header_is_sent_exactly_once() {
        let client = reqwest::Client::new();
        let salts = Salts::default();
        let devices = Devices::new();
        let aigis = |spec: RequestSpec| {
            let request = build(&client, &salts, &devices, spec).build().unwrap();
            request
                .headers()
                .get_all("x-rpc-aigis")
                .iter()
                .map(|v| v.to_str().unwrap().to_string())
                .collect::<Vec<String>>()
        };
        let url = "https://example.invalid/";
        assert_eq!(aigis(RequestSpec::post(url, Profile::XRpc2, serde_json::json!({}))), [""]);
        assert_eq!(
            aigis(
                RequestSpec::post(url, Profile::XRpc2, serde_json::json!({}))
                    .with_aigis("session;base64")
            ),
            ["session;base64"]
        );
        // 其它档位不带该头
        assert!(aigis(RequestSpec::post(url, Profile::XRpc5, serde_json::json!({}))).is_empty());
    }
}
