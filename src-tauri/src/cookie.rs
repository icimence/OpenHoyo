//! Cookie 容器：排序键值对，序列化为 `k1=v1;k2=v2`（与原版 Cookie.cs 行为一致，
//! BTreeMap 对应原版 SortedDictionary，保证 Cookie 头的键序稳定）。

use std::collections::BTreeMap;
use std::fmt;

pub const STUID: &str = "stuid";
pub const MID: &str = "mid";
pub const STOKEN: &str = "stoken";
pub const LTUID: &str = "ltuid";
pub const LTOKEN: &str = "ltoken";
/// v2 票据字段（与 V1 字段同值并存，官方 App 即按此写 Cookie；部分接口只认 v2 字段）
pub const LTUID_V2: &str = "ltuid_v2";
pub const LTMID_V2: &str = "ltmid_v2";
pub const LTOKEN_V2: &str = "ltoken_v2";
pub const ACCOUNT_ID: &str = "account_id";
pub const COOKIE_TOKEN: &str = "cookie_token";
pub const ACCOUNT_ID_V2: &str = "account_id_v2";
pub const ACCOUNT_MID_V2: &str = "account_mid_v2";
pub const COOKIE_TOKEN_V2: &str = "cookie_token_v2";
/// 完整 Cookie 字符串中的设备指纹键（导入时用于提取 device_fp）
#[allow(dead_code)]
pub const DEVICEFP: &str = "DEVICEFP";

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Cookie(pub BTreeMap<String, String>);

impl Cookie {
    pub fn new() -> Self {
        Self(BTreeMap::new())
    }

    /// 解析形如 `k1=v1; k2=v2` 的 cookie 字符串（首个出现的键优先）
    pub fn parse(raw: &str) -> Self {
        let mut map = BTreeMap::new();
        for pair in raw.replace(' ', "").split(';') {
            if pair.is_empty() {
                continue;
            }
            let mut parts = pair.splitn(2, '=');
            let name = parts.next().unwrap_or("").trim();
            let value = parts.next().map(|v| v.trim()).unwrap_or("");
            if !name.is_empty() {
                map.entry(name.to_string())
                    .or_insert_with(|| value.to_string());
            }
        }
        Self(map)
    }

    pub fn insert(&mut self, key: &str, value: impl Into<String>) {
        self.0.insert(key.to_string(), value.into());
    }

    pub fn get(&self, key: &str) -> Option<&String> {
        self.0.get(key)
    }

    #[allow(dead_code)]
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// 提取一组键构造子 Cookie；任一键缺失则返回 None（对应原版 TryGetValuesToCookie）
    pub fn subset(&self, keys: &[&str]) -> Option<Cookie> {
        let mut sub = BTreeMap::new();
        for key in keys {
            let v = self.0.get(*key)?;
            sub.insert((*key).to_string(), v.clone());
        }
        Some(Cookie(sub))
    }

    /// SToken 子凭证（mid + stoken + stuid）
    pub fn stoken(&self) -> Option<Cookie> {
        self.subset(&[MID, STOKEN, STUID])
    }

    /// LToken 子凭证（ltoken + ltuid）
    #[allow(dead_code)]
    pub fn ltoken(&self) -> Option<Cookie> {
        self.subset(&[LTOKEN, LTUID])
    }

    /// CookieToken 子凭证（account_id + cookie_token）
    #[allow(dead_code)]
    pub fn cookie_token(&self) -> Option<Cookie> {
        self.subset(&[ACCOUNT_ID, COOKIE_TOKEN])
    }

    #[allow(dead_code)]
    pub fn device_fp(&self) -> Option<&String> {
        self.0.get(DEVICEFP)
    }
}

impl fmt::Display for Cookie {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let joined: Vec<String> = self.0.iter().map(|(k, v)| format!("{k}={v}")).collect();
        write!(f, "{}", joined.join(";"))
    }
}

/// 构造 SToken 凭证（登录成功后由 aid/mid/stoken 组装）
pub fn build_stoken_cookie(stuid: &str, mid: &str, stoken: &str) -> Cookie {
    let mut c = Cookie::new();
    c.insert(STUID, stuid);
    c.insert(MID, mid);
    c.insert(STOKEN, stoken);
    c
}

/// v2 票据以 `v2_` 开头（UIGF 鉴权文档：LToken / SToken / CookieToken 均分 V1 / V2 两种格式）
fn is_v2(token: &str) -> bool {
    token.starts_with("v2_")
}

/// 构造 LToken 凭证。v2 票据必须与 mid 一起使用：同时写入 ltoken_v2 / ltuid_v2 / ltmid_v2，
/// V1 字段名保留同值（官方 App 的写法，兼容只认其中一种字段名的接口）。
pub fn build_ltoken_cookie(ltuid: &str, mid: &str, ltoken: &str) -> Cookie {
    let mut c = Cookie::new();
    c.insert(LTUID, ltuid);
    c.insert(LTOKEN, ltoken);
    if is_v2(ltoken) {
        c.insert(LTUID_V2, ltuid);
        c.insert(LTMID_V2, mid);
        c.insert(LTOKEN_V2, ltoken);
    }
    c
}

/// 构造 CookieToken 凭证，v2 字段规则同 [`build_ltoken_cookie`]
pub fn build_cookie_token_cookie(account_id: &str, mid: &str, cookie_token: &str) -> Cookie {
    let mut c = Cookie::new();
    c.insert(ACCOUNT_ID, account_id);
    c.insert(COOKIE_TOKEN, cookie_token);
    if is_v2(cookie_token) {
        c.insert(ACCOUNT_ID_V2, account_id);
        c.insert(ACCOUNT_MID_V2, mid);
        c.insert(COOKIE_TOKEN_V2, cookie_token);
    }
    c
}

#[cfg(test)]
mod tests {
    use super::*;

    /// V1 票据：维持原有两组字段
    #[test]
    fn v1_tokens_keep_the_legacy_fields() {
        let ltoken = build_ltoken_cookie("100", "mid_x", "abc123");
        assert_eq!(ltoken.to_string(), "ltoken=abc123;ltuid=100");
        let cookie_token = build_cookie_token_cookie("100", "mid_x", "abc123");
        assert_eq!(cookie_token.to_string(), "account_id=100;cookie_token=abc123");
    }

    /// V2 票据：换票接口签发的格式，下游接口依赖 v2 字段与 mid
    #[test]
    fn v2_tokens_carry_the_v2_fields_and_mid() {
        let ltoken = build_ltoken_cookie("100", "mid_x", "v2_long");
        assert_eq!(
            ltoken.to_string(),
            "ltmid_v2=mid_x;ltoken=v2_long;ltoken_v2=v2_long;ltuid=100;ltuid_v2=100"
        );
        let cookie_token = build_cookie_token_cookie("100", "mid_x", "v2_long");
        assert_eq!(
            cookie_token.to_string(),
            "account_id=100;account_id_v2=100;account_mid_v2=mid_x;cookie_token=v2_long;cookie_token_v2=v2_long"
        );
    }

    /// 换新后的凭证落库再读出，v2 字段不能丢
    #[test]
    fn v2_credentials_survive_persistence() {
        let raw = format!(
            "{};{}",
            build_ltoken_cookie("100", "mid_x", "v2_l"),
            build_cookie_token_cookie("100", "mid_x", "v2_c")
        );
        let parsed = Cookie::parse(&raw);
        assert_eq!(parsed.get(LTOKEN_V2).unwrap(), "v2_l");
        assert_eq!(parsed.get(LTMID_V2).unwrap(), "mid_x");
        assert_eq!(parsed.get(COOKIE_TOKEN_V2).unwrap(), "v2_c");
        assert_eq!(parsed.get(ACCOUNT_MID_V2).unwrap(), "mid_x");
    }
}
