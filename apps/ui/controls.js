for (const field of document.querySelectorAll('.upload-field')) {
  const input = field.querySelector('input[type=file]');
  const name = field.querySelector('[data-file-name]');
  const info = field.querySelector('[data-file-info]');
  const reset = field.querySelector('[data-file-clear]');
  const defaultName = name.textContent,
    defaultInfo = info.textContent;
  function refresh() {
    const file = input.files?.[0];
    name.textContent = file?.name || defaultName;
    info.textContent = file
      ? Math.max(1, Math.ceil(file.size / 1024)) + ' KB'
      : defaultInfo;
    reset.hidden = !file;
  }
  input.addEventListener('change', refresh);
  reset.addEventListener('click', () => {
    input.value = '';
    refresh();
    input.focus();
  });
  input.form?.addEventListener('reset', () => requestAnimationFrame(refresh));
  field.classList.add('file-ready');
  refresh();
}
