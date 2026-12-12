#!/usr/bin/env bash
# 使用 Build Tools 36、37 两种输出格式，单独测试证书检查逻辑。
set -euo pipefail
cd "$(dirname "$0")"
export ANDROID_HOME=mock-sdk
find() { echo mock-sdk/build-tools/37.0.0/lib/apksigner.jar; }
java() {
  [[ "$*" == *"verify --verbose --print-certs"* ]] || return 1
  printf '%s\n' "$certs"
  return "$result"
}
export -f find java
export result=0 certs
digest=0ee78cd682e786bc263c70ffb752b646462deb99134326732b9fd0de362ddf52
check() {
  local status=reject
  certs=$(printf '%s\n' "Number of signers: $2" "${@:3}")
  if bash verify-apk.sh sample.apk >/dev/null 2>&1; then status=accept; fi
  if [[ "$status" != "$1" ]]; then
    echo "证书检查预期 $1，实际 $status（$certs）" >&2
    exit 1
  fi
}
legacy="Signer #1 certificate SHA-256 digest: $digest"
current="V2 Signer: certificate SHA-256 digest: $digest"
check accept 1 "$legacy"
check accept 1 "$current"
check reject 1 "V2 Signer: certificate SHA-256 digest: ${digest%?}0"
check reject 1 "V2 Signer: public key SHA-256 digest: $digest"
check reject 2 "$current"
check reject 1 "$legacy" "$current"
result=1
check reject 1 "$current"
