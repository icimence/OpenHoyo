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
    Image,
}

pub const MAX_IMAGE_BYTES: usize = 15 * 1024 * 1024;

/// 公开图片同样经过统一的超时、路径脱敏与请求追踪，二进制不经过 JSON 编解码。
pub struct ImageBytes(pub Vec<u8>);

impl<'de> serde::Deserialize<'de> for ImageBytes {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        <&[u8]>::deserialize(d).map(|bytes| Self(bytes.to_vec()))
    }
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

    let req = match build(client, salts, devices, spec) {
        Ok(req) => req,
        Err(e) => {
            log::warn!("[http] {} {} → 请求组装失败: {e}", method, url_path);
            return Err(ApiError::transport(e));
        }
    };

    let mut resp = match req.send().await {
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
    if matches!(response_format, ResponseFormat::Image) {
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if !status.is_success()
            || !(content_type.starts_with("image/")
                || content_type.starts_with("application/octet-stream"))
            || resp
                .content_length()
                .is_some_and(|len| len > MAX_IMAGE_BYTES as u64)
        {
            log::warn!("[http] {method} {url_path} → 图片响应无效 HTTP {status}");
            return Err(ApiError::transport(format!("图片响应无效 HTTP {status}")));
        }
        let mut body = Vec::new();
        while let Some(chunk) = resp.chunk().await.map_err(|e| {
            log::warn!("[http] {method} {url_path} → 图片读取失败");
            ApiError::transport(e.without_url().to_string())
        })? {
            if body.len() + chunk.len() > MAX_IMAGE_BYTES {
                log::warn!("[http] {method} {url_path} → 图片超过大小限制");
                return Err(ApiError::transport("图片超过大小限制"));
            }
            body.extend_from_slice(&chunk);
        }
        let envelope =
            decode_response(response_format, status, &body).map_err(ApiError::transport)?;
        log::info!(
            "[http] {method} {url_path} → OK（{}ms）",
            started.elapsed().as_millis()
        );
        return Ok(HoyoResponse { envelope, aigis });
    }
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

/// 组装请求（伪装头、Cookie、DS、风控会话），不含发送与解析。
///
/// 请求头统一写进一个 HeaderMap，后写的值覆盖同名先写的值。reqwest 的 `header()` 是追加语义，
/// 设备 ID、SDK 版本这类覆盖若直接追加会发出两个同名头，服务端可能读到被覆盖前的那个。
pub(crate) fn build(
    client: &reqwest::Client,
    salts: &Salts,
    devices: &Devices,
    spec: RequestSpec,
) -> Result<reqwest::RequestBuilder, String> {
    let body_str = spec
        .query_body
        .as_ref()
        .map(|v| serde_json::to_string(v).unwrap_or_default());

    let ds_value = spec.ds.as_ref().map(|ds_spec| match ds_spec {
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
    });

    let mut headers = profile_headers(spec.profile, salts, devices)?;
    // x-rpc-aigis 只发一个：有风控会话用会话值，否则为原版的空默认值。
    if let Profile::XRpc2 = spec.profile {
        headers.insert(
            "x-rpc-aigis",
            header_value("x-rpc-aigis", spec.aigis.as_deref().unwrap_or(""))?,
        );
    }
    if let Some(id) = &spec.device_id_override {
        headers.insert("x-rpc-device_id", header_value("x-rpc-device_id", id)?);
    }
    if let Some(cookie) = &spec.cookie {
        headers.insert(reqwest::header::COOKIE, header_value("Cookie", cookie)?);
    }
    if let Some(fp) = &spec.device_fp {
        headers.insert("x-rpc-device_fp", header_value("x-rpc-device_fp", fp)?);
    }
    if let Some(referer) = spec.referer {
        headers.insert(reqwest::header::REFERER, header_value("Referer", referer)?);
    }
    if let Some(ds) = ds_value {
        headers.insert("DS", header_value("DS", &ds)?);
    }
    for (key, value) in &spec.extra_headers {
        let name = reqwest::header::HeaderName::from_bytes(key.as_bytes())
            .map_err(|e| format!("无效的请求头名「{key}」: {e}"))?;
        headers.insert(name, header_value(key, value)?);
    }

    let mut req = client
        .request(spec.method, &spec.url)
        .timeout(spec.timeout)
        .headers(headers);
    if let Some(body) = &body_str {
        req = req
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body.clone());
    }
    Ok(req)
}

/// 请求头值非法时只报头名：值可能是 Cookie、凭证，不能进日志
fn header_value(key: &str, value: &str) -> Result<reqwest::header::HeaderValue, String> {
    reqwest::header::HeaderValue::from_str(value).map_err(|e| format!("请求头 {key} 的值无效: {e}"))
}

fn decode_response<T: DeserializeOwned>(
    format: ResponseFormat,
    status: reqwest::StatusCode,
    bytes: &[u8],
) -> Result<Envelope<T>, String> {
    match format {
        ResponseFormat::Envelope => serde_json::from_slice(bytes).map_err(|e| e.to_string()),
        ResponseFormat::Image => {
            use serde::de::value::{BorrowedBytesDeserializer, Error};
            let data = T::deserialize(BorrowedBytesDeserializer::<Error>::new(bytes))
                .map_err(|e| e.to_string())?;
            Ok(Envelope {
                retcode: 0,
                message: String::new(),
                data: Some(data),
            })
        }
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

fn profile_headers(
    profile: Profile,
    salts: &Salts,
    devices: &Devices,
) -> Result<reqwest::header::HeaderMap, String> {
    use reqwest::header::{HeaderMap, HeaderValue};

    let mut headers = HeaderMap::new();
    macro_rules! set {
        ($key:expr, $value:expr) => {
            headers.insert(
                $key,
                HeaderValue::from_str($value).map_err(|e| e.to_string())?,
            );
        };
    }
    set!(reqwest::header::ACCEPT, "application/json");
    match profile {
        Profile::Public => {
            set!(reqwest::header::USER_AGENT, "OpenHoyo-Updater");
            set!(reqwest::header::CACHE_CONTROL, "no-cache");
        }
        Profile::XRpc2 => {
            set!(reqwest::header::USER_AGENT, &salts.cn_user_agent());
            set!("x-rpc-app_id", constants::APP_ID_BBS);
            set!("x-rpc-app_version", &salts.cn_version);
            set!("x-rpc-client_type", "2");
            set!("x-rpc-device_id", &devices.id36);
            set!("x-rpc-device_name", "");
            set!("x-rpc-game_biz", "bbs_cn");
            set!("x-rpc-sdk_version", "2.16.0");
        }
        Profile::XRpc => {
            set!(reqwest::header::USER_AGENT, &salts.cn_user_agent());
            set!("x-rpc-app_version", &salts.cn_version);
            set!("x-rpc-client_type", "5");
            set!("x-rpc-device_id", &devices.id36);
        }
        Profile::XRpc5 => {
            set!(reqwest::header::USER_AGENT, constants::HOYOPLAY_USER_AGENT);
            set!("x-rpc-app_id", constants::APP_ID_HYP_CN);
            set!("x-rpc-client_type", "3");
        }
        Profile::XRpc3 => {
            set!(reqwest::header::USER_AGENT, &salts.os_user_agent());
            set!("x-rpc-app_version", &salts.os_version);
            set!("x-rpc-client_type", "5");
            set!("x-rpc-language", "zh-cn");
            set!("x-rpc-device_id", &devices.id36);
        }
        Profile::XRpc6 => {
            set!(reqwest::header::USER_AGENT, constants::HOYOPLAY_USER_AGENT);
            set!("x-rpc-app_id", constants::APP_ID_HYP_OS);
            set!("x-rpc-client_type", "3");
            set!("x-rpc-device_id", &devices.id53);
        }
        Profile::Bbs => {
            set!(reqwest::header::USER_AGENT, &salts.cn_user_agent());
        }
    }
    Ok(headers)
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
            let request = build(&client, &salts, &devices, spec)
                .unwrap()
                .build()
                .unwrap();
            request
                .headers()
                .get_all("x-rpc-aigis")
                .iter()
                .map(|v| v.to_str().unwrap().to_string())
                .collect::<Vec<String>>()
        };
        let url = "https://example.invalid/";
        assert_eq!(
            aigis(RequestSpec::post(
                url,
                Profile::XRpc2,
                serde_json::json!({})
            )),
            [""]
        );
        assert_eq!(
            aigis(
                RequestSpec::post(url, Profile::XRpc2, serde_json::json!({}))
                    .with_aigis("session;base64")
            ),
            ["session;base64"]
        );
        // 其它档位不带该头
        assert!(aigis(RequestSpec::post(
            url,
            Profile::XRpc5,
            serde_json::json!({})
        ))
        .is_empty());
    }

    /// 覆盖档位默认值时不能出现两个同名头：换票请求把 sdk_version 覆盖成 passport SDK 的值，
    /// 追加语义会让服务端可能读到被覆盖前的那个
    #[test]
    fn overrides_replace_profile_headers() {
        let client = reqwest::Client::new();
        let salts = Salts::default();
        let devices = Devices::new();
        let assemble = |spec: RequestSpec| {
            build(&client, &salts, &devices, spec)
                .unwrap()
                .build()
                .unwrap()
        };
        let values = |request: &reqwest::Request, name: &str| {
            request
                .headers()
                .get_all(name)
                .iter()
                .map(|v| v.to_str().unwrap().to_string())
                .collect::<Vec<String>>()
        };
        let url = "https://example.invalid/";
        let request = assemble(
            RequestSpec::post(url, Profile::XRpc2, serde_json::json!({}))
                .with_header("x-rpc-sdk_version", "2.44.0")
                .with_device_id("other-device".into()),
        );
        assert_eq!(values(&request, "x-rpc-sdk_version"), ["2.44.0"]);
        assert_eq!(values(&request, "x-rpc-device_id"), ["other-device"]);
        assert_eq!(values(&request, "x-rpc-client_type"), ["2"]);
        let request = assemble(RequestSpec::post(
            url,
            Profile::XRpc2,
            serde_json::json!({}),
        ));
        assert_eq!(
            values(&request, "x-rpc-device_id"),
            std::slice::from_ref(&devices.id36)
        );
        assert_eq!(values(&request, "x-rpc-sdk_version"), ["2.16.0"]);
    }

    /// 请求头值非法时拒绝组装，错误信息只含头名，不含值（值可能是凭证）
    #[test]
    fn invalid_header_value_is_rejected_without_echoing_it() {
        let client = reqwest::Client::new();
        let salts = Salts::default();
        let devices = Devices::new();
        let spec = RequestSpec::get("https://example.invalid/", Profile::Bbs)
            .with_cookie_raw("stoken=secret-value\n".to_string());
        let err = build(&client, &salts, &devices, spec).unwrap_err();
        assert!(err.contains("Cookie"), "{err}");
        assert!(!err.contains("secret-value"), "{err}");
    }
}
