import { MAX_HDR_BYTES, resolvePolyHavenHdr } from './engine/hdr.mjs';

export function mountHdrChooser(host, tr, apply) {
  host.innerHTML = `<summary id="hdr-heading"></summary>
  <div class="hdr-panel">
    <p id="hdr-active" role="status" dir="auto"></p>
    <div class="hdr-actions">
      <input id="hdr-file" type="file" accept=".hdr,image/vnd.radiance" hidden>
      <button id="hdr-choose" type="button" aria-describedby="hdr-hint hdr-status"></button>
      <button id="hdr-default" type="button"></button>
      <button id="hdr-save" type="button" hidden></button>
    </div>
    <p class="hint" id="hdr-hint"></p>
    <form class="hdr-download-form">
      <label class="field"><span id="hdr-url-label" class="field-title"></span><input id="hdr-url" type="text" inputmode="url" dir="ltr" maxlength="250" placeholder="https://polyhaven.com/a/lebombo" aria-describedby="hdr-status"></label>
      <label class="field"><span id="hdr-size-label" class="field-title"></span><select id="hdr-size"><option value="1k">1K</option><option value="2k">2K</option><option value="4k">4K</option></select></label>
      <button id="hdr-download" type="submit"></button>
    </form>
    <p id="hdr-status" class="hint" role="status"></p>
    <a id="hdr-browse" href="https://polyhaven.com/hdris" target="_blank" rel="noreferrer"></a>
  </div>`;
  const $ = id => host.querySelector(`#hdr-${id}`);
  const file = $('file'), url = $('url'), download = $('download'), save = $('save');
  let source = null, pending = null, status = '';

  function sync() {
    const label = source?.asset ? tr.t('hdrPolyAsset', { id: source.asset.id, size: source.asset.resolution.toUpperCase() })
      : source?.name ?? tr.t('hdrEmbedded');
    $('active').textContent = tr.t('hdrSelected', { label });
    $('status').textContent = status ? tr.t(status) : '';
    download.disabled = Boolean(pending);
    $('default').disabled = !source && !pending;
    save.hidden = !source?.asset;
  }

  function setLocale(next) {
    tr = next;
    for (const [id, key] of [
      ['heading', 'hdrHeading'], ['choose', 'hdrChoose'], ['default', 'hdrDefault'], ['save', 'hdrSave'],
      ['hint', 'hdrHint'], ['url-label', 'hdrUrl'], ['size-label', 'hdrSize'], ['download', 'hdrDownload'], ['browse', 'hdrBrowse']
    ]) $(id).textContent = tr.t(key);
    file.setAttribute('aria-label', tr.t('hdrChoose'));
    sync();
  }

  async function load(getBlob, next) {
    pending?.abort();
    const request = pending = new AbortController();
    status = 'hdrLoading';
    sync();
    let failed = next.asset ? 'hdrDownloadFailed' : 'hdrInvalid';
    try {
      const blob = await getBlob(request.signal);
      if (request !== pending) return;
      failed = 'hdrInvalid';
      if (blob.size > MAX_HDR_BYTES) throw new Error('HDR file is too large.');
      const bytes = await blob.arrayBuffer();
      if (request !== pending) return;
      apply(bytes);
      source = next.asset ? { ...next, bytes } : next;
      status = '';
    } catch {
      if (request === pending) status = failed;
    } finally {
      if (request === pending) {
        pending = null;
        sync();
      }
    }
  }

  function reset() {
    pending?.abort();
    pending = null;
    if (source) apply(null);
    source = null;
    status = '';
    url.removeAttribute('aria-invalid');
    sync();
  }

  $('choose').addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;
    url.removeAttribute('aria-invalid');
    load(() => selected, { name: selected.name });
  });
  $('default').addEventListener('click', reset);
  url.addEventListener('input', () => {
    url.removeAttribute('aria-invalid');
    if (status === 'hdrBadUrl') { status = ''; sync(); }
  });
  host.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    const asset = resolvePolyHavenHdr(url.value, $('size').value);
    if (!asset) {
      url.setAttribute('aria-invalid', 'true');
      status = 'hdrBadUrl';
      sync();
      url.focus();
      return;
    }
    url.removeAttribute('aria-invalid');
    load(async signal => {
      const res = await fetch(asset.url, { signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
      if (!res.ok || Number(res.headers.get('content-length')) > MAX_HDR_BYTES) throw new Error('HDR download failed.');
      return res.blob();
    }, { asset });
  });
  save.addEventListener('click', () => {
    const href = URL.createObjectURL(new Blob([source.bytes], { type: 'image/vnd.radiance' }));
    const link = document.createElement('a');
    link.href = href;
    link.download = source.asset.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  });
  setLocale(tr);
  return { reset, setLocale };
}
