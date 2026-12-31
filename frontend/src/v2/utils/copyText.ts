// On an HTTP intranet navigator.clipboard may be missing. Keep the fallback
// synchronous with the click and check its return value before claiming success.
export async function copyText(value: string): Promise<boolean> {
  if (!value) return false;
  if (navigator.clipboard?.writeText) {
    let timer = 0;
    try {
      await Promise.race([
        navigator.clipboard.writeText(value),
        new Promise<never>((_, reject) => { timer = window.setTimeout(reject, 1500); }),
      ]);
      return true;
    } catch {
      // A policy or permission prompt can deny writes even over HTTPS.
    } finally {
      window.clearTimeout(timer);
    }
  }
  const field = document.createElement('textarea');
  const active = document.activeElement;
  field.value = value;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;font-size:16px';
  const dialog = active?.closest('dialog[open], [role="dialog"]');
  (dialog || document.body).appendChild(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, field.value.length);
    return document.execCommand('copy') === true;
  } catch {
    return false;
  } finally {
    field.remove();
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
  }
}
