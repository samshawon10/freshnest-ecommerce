const loadAlerts = async () => (await import("sweetalert2")).default;

let confirming = false;
export async function notify(
  titleText: string,
  icon: "success" | "error" | "warning" = "success",
) {
  const Swal = await loadAlerts().catch(() => null);
  if (!Swal) return;
  if (
    confirming ||
    (Swal.isVisible() && Swal.getTitle()?.textContent === titleText)
  )
    return;
  void Swal.fire({
    toast: true,
    position: "bottom-end",
    icon,
    titleText,
    showConfirmButton: false,
    timer: icon === "success" ? 3000 : 5000,
    timerProgressBar: true,
    animation: false,
    didOpen: (popup) => {
      popup.setAttribute("role", icon === "success" ? "status" : "alert");
      popup.setAttribute(
        "aria-live",
        icon === "success" ? "polite" : "assertive",
      );
    },
  });
}

export async function confirmDelete(text: string) {
  if (confirming) return false;
  const source = document.activeElement;
  confirming = true;
  try {
    const Swal = await loadAlerts();
    const result = await Swal.fire({
      titleText: "Confirm deletion",
      text,
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Delete",
      cancelButtonText: "Cancel",
      focusCancel: true,
      confirmButtonColor: "#a33229",
      cancelButtonColor: "#164E35",
      animation: false,
      returnFocus: false,
    });
    return result.isConfirmed;
  } catch {
    return false;
  } finally {
    if (source instanceof HTMLElement) source.focus();
    confirming = false;
  }
}
