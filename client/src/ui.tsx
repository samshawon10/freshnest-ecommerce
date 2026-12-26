import React, {
  useEffect,
  useId,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { LoaderCircle } from "lucide-react";
export function Button({
  className = "",
  type = "button",
  ...props
}: ComponentProps<"button">) {
  return (
    <button
      type={type}
      className={
        "min-h-11 rounded-control bg-forest px-5 py-2 font-bold text-white hover:brightness-110 disabled:opacity-50 " +
        className
      }
      {...props}
    />
  );
}
export function Input({
  label,
  error,
  id,
  className = "",
  ...props
}: ComponentProps<"input"> & { label: string; error?: string }) {
  const uid = useId(),
    key = id ?? uid;
  return (
    <label className="grid gap-2" htmlFor={key}>
      {label}
      <input
        {...props}
        id={key}
        aria-invalid={!!error}
        aria-describedby={error ? key + "-error" : props["aria-describedby"]}
        className={
          "min-h-11 rounded-control border bg-surface px-3 " + className
        }
      />
      {error && (
        <span id={key + "-error"} role="alert" className="text-sm text-red-800">
          {error}
        </span>
      )}
    </label>
  );
}
export function Form(props: ComponentProps<"form">) {
  return <form className="grid gap-4" {...props} />;
}
export function Dialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-md max-w-[92vw] rounded-panel bg-surface p-6 shadow-panel backdrop:bg-ink/40"
    >
      <h2 id={id} className="text-xl font-bold">
        {title}
      </h2>
      {children}
      <Button onClick={onClose}>Close</Button>
    </dialog>
  );
}
export function Notice({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <div
      role={error ? "alert" : "status"}
      className={error ? "text-red-800" : "text-forest"}
    >
      {children}
    </div>
  );
}
export function Loading() {
  return (
    <Notice>
      <LoaderCircle aria-hidden className="inline motion-safe:animate-spin" />{" "}
      Loading…
    </Notice>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-8 text-center">{children}</p>;
}
export function ErrorState({
  children,
  retry,
}: {
  children: ReactNode;
  retry?: () => void;
}) {
  return (
    <Notice error>
      {children} {retry && <Button onClick={retry}>Retry</Button>}
    </Notice>
  );
}
export function ProductImage({
  alt,
  ...props
}: ComponentProps<"img"> & { alt: string }) {
  return (
    <img
      width={320}
      height={320}
      loading="lazy"
      {...props}
      alt={alt}
      onError={(e) => {
        const img = e.currentTarget;
        if (!img.src.endsWith("/images/fallback.svg")) {
          img.srcset = "";
          img.src = "/images/fallback.svg";
        }
      }}
    />
  );
}
