import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import { ToastMessage } from "../types";

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed top-16 right-5 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none">
      {toasts.map((toast) => {
        const styles =
          toast.kind === "success"
            ? "bg-slate-900/95 border-emerald-500/40 text-emerald-200"
            : toast.kind === "error"
            ? "bg-slate-900/95 border-red-500/40 text-red-200"
            : "bg-slate-900/95 border-blue-500/40 text-blue-200";

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto px-3.5 py-2.5 rounded-xl border shadow-2xl backdrop-blur-md flex items-center justify-between gap-2.5 text-xs font-medium ${styles}`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {toast.kind === "success" && <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />}
              {toast.kind === "error" && <AlertCircle size={15} className="text-red-400 shrink-0" />}
              {toast.kind === "info" && <Info size={15} className="text-blue-400 shrink-0" />}
              <span className="truncate" title={toast.text}>
                {toast.text}
              </span>
            </div>
            <button
              onClick={() => onDismiss(toast.id)}
              className="p-0.5 text-slate-400 hover:text-white cursor-pointer shrink-0"
              aria-label="Dismiss notification"
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
