import { type ReactNode } from "react";
import { CenterMorphModal, CenterMorphModalContent } from "@/components/motion/center-morph-modal";
import { Toaster, toast as notify } from "@/components/motion/animated-toast-stack";
import { Button } from "./components";
import { mdToHtml } from "./md";
import { store } from "./store";

interface DialogOptions {
  cancelable?: boolean;
  cancelText?: string;
  danger?: boolean;
  wide?: boolean;
  onCancel?: () => void;
  onOk?: () => void;
}
interface Dialog extends DialogOptions {
  id: number;
  title: string;
  body: ReactNode;
  okText: string | null;
}
let serial = 0;
const current = store<Dialog | null>(null);
export const dialogOpen = () => current.get() !== null;
export function closeDialog() {
  current.set(null);
}
export function openDialog(
  title: string,
  body: ReactNode,
  okText: string | null = null,
  options: DialogOptions = {},
) {
  const id = ++serial;
  current.set({ id, title, body, okText, ...options });
  return {
    active: () => current.get()?.id === id,
    close: () => {
      if (current.get()?.id === id) closeDialog();
    },
    update: (changes: Partial<DialogOptions> & { body?: ReactNode }) => {
      const dialog = current.get();
      if (dialog?.id === id) current.set({ ...dialog, ...changes });
    },
  };
}

export function confirmDialog(
  title: string,
  message: ReactNode,
  confirmText = "删除",
  danger = true,
): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (confirmed: boolean) => {
      closeDialog();
      resolve(confirmed);
    };
    openDialog(title, <p className="whitespace-pre-wrap">{message}</p>, confirmText, {
      danger,
      onOk: () => finish(true),
      onCancel: () => finish(false),
    });
  });
}

export function Notes({ text }: { text: string }) {
  return <div className="fd-notes" dangerouslySetInnerHTML={{ __html: mdToHtml(text) }} />;
}

export function toast(message: string, kind: "success" | "error" | "info" = "info") {
  const duration = kind === "error" ? 6000 : 3600;
  if (message.length > 26) {
    const label = kind === "error" ? "操作未完成" : kind === "success" ? "操作完成" : "提示";
    notify[kind](label, { description: message, duration });
  } else notify[kind](message, { duration });
}

export function DialogHost() {
  const dialog = current.useValue();
  const cancelable = dialog?.cancelable !== false;
  const cancel = () => {
    if (cancelable && dialog?.id === current.get()?.id) (dialog?.onCancel ?? closeDialog)();
  };
  return (
    <>
      <CenterMorphModal
        open={!!dialog}
        onOpenChange={(v) => {
          if (!v) cancel();
        }}
      >
        <CenterMorphModalContent
          ariaLabel={dialog?.title ?? "对话框"}
          dismissible={cancelable}
          showCloseButton={cancelable}
          backdropClassName="bg-slate-950/35"
          className={dialog?.wide ? "fd-modal max-w-3xl" : "fd-modal max-w-md"}
        >
          {dialog && (
            <div className="fd-modal-inner" key={dialog.id}>
              <h2>{dialog.title}</h2>
              <div className="fd-modal-body">{dialog.body}</div>
              {(dialog.okText || dialog.cancelText) && (
                <footer className="fd-modal-actions">
                  {cancelable && (
                    <Button variant="secondary" onClick={cancel}>
                      {dialog.cancelText ?? "取消"}
                    </Button>
                  )}
                  {dialog.okText && (
                    <Button
                      className={dialog.danger ? "fd-danger" : undefined}
                      onClick={dialog.onOk ?? closeDialog}
                    >
                      {dialog.okText}
                    </Button>
                  )}
                </footer>
              )}
            </div>
          )}
        </CenterMorphModalContent>
      </CenterMorphModal>
      <Toaster closeButton className="fd-toaster" labels={{ region: "操作通知", dismiss: "关闭通知" }} />
    </>
  );
}
