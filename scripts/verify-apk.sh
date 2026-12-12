#!/usr/bin/env bash
# 使用 Android SDK 的 apksigner。先验证文件，再对比正式版证书，避免误发调试包。
set -euo pipefail
apk=${1:?用法：bash scripts/verify-apk.sh <安装包.apk>}
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:?请设置 ANDROID_HOME}}
signer=$(find "$sdk/build-tools" -name apksigner.jar -type f | sort -V | tail -1)
if [[ -z "$signer" ]]; then
  echo "Android SDK 中缺少 apksigner" >&2
  exit 1
fi

# v0.2.4 和 v0.2.5 均使用这张证书。只接受一个签名者。
expected=0ee78cd682e786bc263c70ffb752b646462deb99134326732b9fd0de362ddf52
certs=$(java -jar "$signer" verify --verbose --print-certs "$apk" | tr -d '\r')
# Build Tools 37 将「Signer #1」改为「V2 Signer:」。同时核对签名者数量和唯一的证书指纹。
signers=$(awk '/^Number of signers: / {print $NF}' <<< "$certs")
actual=$(awk '/^(Signer #[0-9]+|V[0-9]+([.][0-9]+)? Signer:) certificate SHA-256 digest: / {print tolower($NF)}' <<< "$certs")
if [[ "$signers" != 1 || -z "$actual" ]]; then
  echo "APK 签名者数量异常或无法识别证书，停止上传" >&2
  exit 1
fi
if [[ "$actual" != "$expected" ]]; then
  echo "APK 签名证书与已发布版本不一致，停止上传" >&2
  exit 1
fi
echo "APK 验签通过，证书 SHA-256 $actual"
