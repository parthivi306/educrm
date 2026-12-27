// Runs before everything else. If a part of the page doesn't arrive (a weak network, or a new version
// went online while the page was open), the page loads once more. It never just stays blank.
(() => {
  const AGAIN = 'loaded-again';
  const blank = () => !document.getElementById('root')?.hasChildNodes();
  const explain = () => {
    if (!blank()) return;
    const hindi = navigator.language.startsWith('hi');
    const box = document.createElement('div');
    box.setAttribute('role', 'alert');
    Object.assign(box.style, { font: '17px/1.6 system-ui, sans-serif', maxWidth: '22em', margin: '20vh auto 0', padding: '0 20px', textAlign: 'center' });
    const text = document.createElement('p');
    text.textContent = hindi ? 'यह पेज पूरा लोड नहीं हुआ। इंटरनेट देखें और फिर कोशिश करें।' : 'This page did not load completely. Check the connection and try again.';
    const button = document.createElement('button');
    button.textContent = hindi ? 'फिर से लोड करें' : 'Load again';
    Object.assign(button.style, { font: 'inherit', padding: '8px 18px', marginTop: '12px' });
    button.onclick = () => location.reload();
    box.append(text, button);
    document.getElementById('root')?.append(box);
  };
  addEventListener('error', ({ target }) => {
    if (!(target instanceof HTMLScriptElement) && !(target instanceof HTMLLinkElement && target.rel !== 'icon')) return;
    try {
      if (Date.now() - Number(sessionStorage.getItem(AGAIN)) > 30_000) {
        sessionStorage.setItem(AGAIN, String(Date.now()));
        return location.reload();
      }
    } catch { /* No storage here. Then nothing would stop a second reload, so it explains instead. */ }
    if (document.readyState === 'complete') explain();
    else addEventListener('load', explain);
  }, true);
  // Nothing failed, but nothing arrived either.
  setTimeout(explain, 15_000);
})();
