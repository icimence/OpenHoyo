export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const field = document.createElement("textarea");
    field.value = text;
    field.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    (document.querySelector(".fd-modal-body") ?? document.body).appendChild(field);
    try {
      field.select();
      if (!document.execCommand("copy")) throw new Error("无法写入剪贴板");
    } finally {
      field.remove();
    }
  }
}
