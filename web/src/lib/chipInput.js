/*
 * Chip input. Converts a wrapper element + hidden <input> pair into
 * a chip-style multi-value input. The hidden input's `.value` stays
 * the canonical store (a comma-separated string), so any existing
 * code that reads or writes the input keeps working — including
 * Enter-runs-search bindings, form serialisation, etc.
 *
 * Markup contract:
 *   <div class="chip-input" data-target="roll">
 *     <input type="hidden" id="roll" />
 *     <input class="chip-input-text" type="text" placeholder="..." />
 *   </div>
 *
 * Chips render as <span class="chip"> children inserted before the
 * text input. The text input is where new values are typed; Enter
 * or comma commits, Backspace on empty input removes the last
 * chip, paste of "1,2,3" expands into three chips immediately.
 *
 * Callers can pass `onEnterEmpty` to forward Enter-on-empty events
 * (the existing main.js binds Enter-runs-search on every search
 * input; this hook keeps that behaviour without main.js needing
 * to know about the chip-input details).
 */

/**
 * @param {HTMLElement} wrapperEl - the .chip-input wrapper
 * @param {Object} [opts]
 * @param {() => void} [opts.onEnterEmpty] - fires on Enter when the text input is empty
 * @returns {boolean} false if the markup is incomplete
 */
export function initChipInput(wrapperEl, { onEnterEmpty } = {}) {
  if (!wrapperEl) return false;
  const targetId = wrapperEl.dataset.target;
  const hidden = targetId ? document.getElementById(targetId) : null;
  const textInput = wrapperEl.querySelector('.chip-input-text');
  if (!hidden || !textInput) return false;

  // Internal state. Seeded from the hidden input's initial value
  // so callers can pre-populate by setting hidden.value before
  // calling init.
  let values = parseList(hidden.value);

  // Split on comma, semicolon, ampersand, or whitespace so a pasted/typed
  // "03031870000 & 3031865000" (or space/semicolon-separated) expands into one
  // chip per value. The canonical hidden store stays comma-joined, so this
  // reads its own output back cleanly. Chip values here are roll numbers with
  // no internal separators, so whitespace-splitting is safe.
  function parseList(s) {
    return String(s ?? '')
      .split(/[\s,;&]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }

  // Re-read the hidden input and repaint. The chip list is INTERNAL state
  // seeded once at init, so a caller that sets `hidden.value` itself — the
  // saved-search loader does — would otherwise move the filter while the
  // chips on screen went on showing the old roll. Deliberately a custom
  // event rather than listening to 'input': sync() dispatches 'input'
  // itself, and listening to it would loop.
  hidden.addEventListener('chip-input:reseed', () => {
    values = parseList(hidden.value);
    render();
  });

  function sync() {
    hidden.value = values.join(',');
    // Dispatch input + change so any listeners (URL state writer,
    // filter refilter etc.) see the update. `bubbles: true` so a
    // listener bound on the wrapper or the document catches it.
    hidden.dispatchEvent(new Event('input', { bubbles: true }));
    hidden.dispatchEvent(new Event('change', { bubbles: true }));
    render();
  }

  function render() {
    // Remove existing chips; text input stays put.
    for (const chip of wrapperEl.querySelectorAll('.chip')) chip.remove();
    for (const v of values) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      // Chip text sits in its own span so the copy + remove buttons
      // can flank it without textContent-replacement clobbering them
      // on the "Copied!" feedback path.
      const text = document.createElement('span');
      text.className = 'chip-text';
      text.textContent = v;
      chip.appendChild(text);
      // Copy button — copies this chip's value to clipboard.
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'chip-copy';
      copyBtn.setAttribute('aria-label', `Copy ${v}`);
      copyBtn.title = `Copy ${v} to clipboard`;
      copyBtn.innerHTML = clipboardSvg();
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        copyChipText(v, copyBtn);
      });
      chip.appendChild(copyBtn);
      // Remove button.
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'chip-remove';
      removeBtn.setAttribute('aria-label', `Remove ${v}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        removeValue(v);
      });
      chip.appendChild(removeBtn);
      wrapperEl.insertBefore(chip, textInput);
    }
  }

  function clipboardSvg() {
    return '<svg viewBox="0 0 16 16" aria-hidden="true">'
      + '<rect x="4" y="3" width="8" height="11" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/>'
      + '<rect x="6" y="1.5" width="4" height="2.5" rx="0.6" fill="currentColor"/>'
      + '</svg>';
  }

  function checkSvg() {
    return '<svg viewBox="0 0 16 16" aria-hidden="true">'
      + '<path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
      + '</svg>';
  }

  function copyChipText(text, btn) {
    const flash = () => {
      btn.innerHTML = checkSvg();
      btn.classList.add('chip-copy-success');
      setTimeout(() => {
        btn.innerHTML = clipboardSvg();
        btn.classList.remove('chip-copy-success');
      }, 1200);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(flash, () => { /* swallow */ });
    } else {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        flash();
      } catch { /* no-op */ }
    }
  }

  function removeValue(v) {
    const idx = values.indexOf(v);
    if (idx >= 0) {
      values.splice(idx, 1);
      sync();
    }
  }

  function commit() {
    const raw = textInput.value.trim();
    if (!raw) return false;
    const parts = parseList(raw);
    let added = false;
    for (const p of parts) {
      if (!values.includes(p)) {
        values.push(p);
        added = true;
      }
    }
    textInput.value = '';
    if (added) sync();
    else render();
    return added;
  }

  textInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const committed = commit();
      if (committed) {
        // Stop here — committing the chip is the action.
        e.preventDefault();
      } else if (onEnterEmpty) {
        // Empty text + Enter -> run the caller's action (e.g. search).
        e.preventDefault();
        onEnterEmpty();
      }
    } else if (e.key === ',') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Backspace' && !textInput.value && values.length) {
      values.pop();
      sync();
    }
  });

  // Commit on blur so a half-typed value doesn't ghost when the
  // user clicks Search. Tiny timeout so a click on the X button
  // can fire its own handler before the blur commit.
  textInput.addEventListener('blur', () => {
    setTimeout(() => { commit(); }, 50);
  });

  // For a caller about to read the hidden input: take what is typed now. A
  // quick click on Search arrives before the blur timer above has run.
  hidden.addEventListener('chip-input:commit', () => { commit(); });

  // Paste of comma-separated text expands immediately. The native
  // paste fires the keydown listener too, but the input value
  // hasn't updated yet at that point — easier to handle here.
  textInput.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text');
    if (!text || !/[\s,;&]/.test(text)) return; // single token → let default handle
    e.preventDefault();
    const before = textInput.value;
    textInput.value = before + text;
    commit();
  });

  // Click anywhere on the wrapper focuses the text input so the
  // chip area reads like a normal text field.
  wrapperEl.addEventListener('click', (e) => {
    if (e.target.closest('.chip-remove')) return;
    textInput.focus();
  });

  // Initial render so any preloaded value (from URL state, etc.) shows.
  render();
  return true;
}
