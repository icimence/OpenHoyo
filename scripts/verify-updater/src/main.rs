//! 离线核对 Tauri 的最新版本清单和 Windows 安装包。只信任应用内置公钥。
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{Error, PublicKey, Signature};
use serde_json::Value;
use std::{env, fs};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn decode(encoded: &str) -> Result<String> {
    Ok(String::from_utf8(STANDARD.decode(encoded)?)?)
}

fn verify(data: &[u8], manifest: &Value, pubkey: &str) -> Result<()> {
    if data.is_empty() {
        return Err("安装包为空".into());
    }
    let platforms = manifest["platforms"]
        .as_object()
        .filter(|p| !p.is_empty())
        .ok_or("更新清单缺少平台")?;
    // 当前发布器要求各平台别名指向同一个安装包，逐一核对，不能漏掉备用条目。
    let key = PublicKey::decode(&decode(pubkey)?)?;
    let mut changed = data.to_vec();
    changed[data.len() / 2] ^= 0xff;
    if changed == data {
        return Err("篡改测试未改变文件内容".into());
    }
    for (platform, entry) in platforms {
        let encoded = entry["signature"].as_str().ok_or("更新清单缺少签名")?;
        let signature = Signature::decode(&decode(encoded)?)?;
        // 与 tauri-plugin-updater::verify_signature 一致，由库处理预哈希及受信注释。
        key.verify(data, &signature, true)
            .map_err(|e| format!("{platform} 原包验签失败：{e}"))?;
        match key.verify(&changed, &signature, true) {
            Err(Error::InvalidSignature) => {}
            Err(e) => return Err(format!("{platform} 篡改测试异常：{e}").into()),
            Ok(()) => return Err(format!("{platform} 误接受了被修改的安装包").into()),
        }
    }
    Ok(())
}

fn main() -> Result<()> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let [manifest_path, installer] = args.as_slice() else {
        return Err("用法：verify-updater <latest.json> <安装包.exe>".into());
    };
    let config: Value = serde_json::from_str(include_str!("../../../src-tauri/tauri.conf.json"))?;
    let pubkey = config["plugins"]["updater"]["pubkey"]
        .as_str()
        .ok_or("缺少更新公钥")?;
    let manifest: Value = serde_json::from_slice(&fs::read(manifest_path)?)?;
    verify(&fs::read(installer)?, &manifest, pubkey)?;
    println!("Windows 安装包及受信注释验签通过，修改一个字节后已拒绝。");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // 用 Tauri CLI 的一次性测试密钥签署 [0x00]。只保留公钥和签名。
    const PUBLIC_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDU5NUIwNUMyRTY1RUMyOEMKUldTTXdsN213Z1ZiV1Y0ZHJaQ2FXRllpU2dxZFZWU3VmSGo0T2FwTEdEZTZVWURDenorNWRISTgK";
    const SIGNATURE: &str = "untrusted comment: signature from tauri secret key
RUSMwl7mwgVbWSrVUrSBF7EnSO56iTRIdFn0o4sjY2iN0rBCSU7YzLa1q7nnRc0it2ROrGK3qbspvy5ceHT7cseLeX1LRFvh0w4=
trusted comment: timestamp:1797059540\tfile:zero.bin
rNH0HJQJ1NkVfVRDbTwkHuJ0MA+OV0qqLBM6LYWMS+94IiqmJoA6vGuKOgMPH0Oxue+mzslMPZEvCpoyZ8vnBQ==
";

    fn manifest() -> Value {
        json!({"platforms": {"windows-x86_64": {"signature": STANDARD.encode(SIGNATURE)}}})
    }

    #[test]
    fn signed_zero_byte_passes_and_changed_file_fails() {
        verify(&[0], &manifest(), PUBLIC_KEY).unwrap();
        assert!(verify(&[1], &manifest(), PUBLIC_KEY).is_err());
    }

    #[test]
    fn changed_trusted_comment_in_another_entry_fails() {
        let mut value = manifest();
        let altered = SIGNATURE.replace("zero.bin", "other.bin");
        value["platforms"]["windows-x86_64-nsis"] = json!({"signature": STANDARD.encode(altered)});
        assert!(verify(&[0], &value, PUBLIC_KEY).is_err());
    }

    #[test]
    fn missing_platforms_or_signature_fails() {
        for value in [
            json!({"platforms": {}}),
            json!({"platforms": {"windows-x86_64": {}}}),
        ] {
            assert!(verify(&[0], &value, PUBLIC_KEY).is_err());
        }
    }
}
