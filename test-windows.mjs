import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const port = process.argv[2] ?? '51639';
const mode = process.argv[3];
const restarting = mode === 'reopen';
const appUrl = process.argv[4] ?? 'https://parole-libre.test/index.html';

async function until(check, timeout = 40_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await sleep(180);
  }
  throw new Error('Délai de vérification dépassé.');
}

const target = await until(async () => {
  try {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return pages.find(page => page.url === appUrl);
  } catch {
    return null;
  }
});
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

let nextId = 0;
const pending = new Map();
socket.addEventListener('message', ({ data }) => {
  const reply = JSON.parse(data);
  if (!pending.has(reply.id)) return;
  const { resolve, reject } = pending.get(reply.id);
  pending.delete(reply.id);
  if (reply.error) reject(new Error(reply.error.message));
  else resolve(reply.result);
});

function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function page(code) {
  const response = await command('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails)
    throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
  return response.result.value;
}

function input(text, cursor = text.length) {
  return page(`(() => {
    const field = document.querySelector('#message');
    field.value = ${JSON.stringify(text)};
    field.setSelectionRange(${cursor}, ${cursor});
    field.dispatchEvent(new Event('input'));
  })()`);
}

function suggestions() {
  return page('Array.from(document.querySelectorAll("#suggestions button"), button => button.textContent)');
}

function isolateDesktopPointer() {
  return page(`(() => {
    // Keep the user's physical pointer out of the simulated dwell and press tests.
    for (const type of ['pointermove', 'pointerover', 'pointerout', 'pointerdown', 'pointerup']) {
      document.addEventListener(type, event => {
        if (event.isTrusted && !window.allowTestMouse) event.stopImmediatePropagation();
      }, true);
    }
  })()`);
}

function dispatchPointer(type, { x, y }, buttons = 0) {
  return page(`document.elementFromPoint(${x}, ${y})?.dispatchEvent(
    new PointerEvent(${JSON.stringify(type)}, {
      bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: ${x}, clientY: ${y}, buttons: ${buttons}
    })
  )`);
}

function showPhraseOption(index) {
  return page(`(() => {
    const target = phrasePageStarts.findLastIndex(start => start <= ${index});
    while (phrasePage < target) get('phrase-scroll-down').click();
    while (phrasePage > target) get('phrase-scroll-up').click();
  })()`);
}

async function completedSuggestions() {
  return until(async () => {
    const labels = await suggestions();
    if (labels.length) return labels;
    const information = await page('document.querySelector("#suggestion-status").textContent');
    if (information.includes('indisponible')) throw new Error(information);
    return null;
  });
}

try {
  await until(() => page('Boolean(document.querySelector("#tiles button"))'));
  assert.equal(await page('location.href'), appUrl);
  if (!['fresh-message', 'reopen', 'standalone'].includes(mode)) {
    await page(`(() => {
      loadSettings({
        ...currentSettings(), beepEnabled: true, computeMode: 'cpu',
        darkMode: false, keyboardLayout: 'alphabetical', zoomPercent: 100, dwellEntryDelay: 0,
        suggestionMinimum: 2, suggestionLimit: 10,
        suggestionSize: 'medium', suggestionHeight: 36, suggestionMinWidth: 0, suggestionDwellDelay: 1000,
      });
      renderAccessSettings();
      renderBoard();
      renderSuggestionSettings();
      updateMessage();
    })()`);
  }
  if (mode === 'punctuation-and-settings') {
    await isolateDesktopPointer();
    await page('dwellEnabled = false; flashEnabled = false; applyZoom();');
    const text = () => page('message.value');
    const type = value => command('Input.insertText', { text: value });
    const press = value => page(`(() => {
      const key = createButton('', 'character', ${JSON.stringify(value)});
      get('keys').append(key);
      key.click();
      key.remove();
    })()`);
    const put = async (value, cursor = value.length) => {
      await page('message.focus()');
      await input(value, cursor);
    };

    await put('Bonjour  ');
    await press(',');
    await press(' ');
    assert.equal(await text(), 'Bonjour, ');
    await page("get('undo').click()");
    assert.equal(await text(), 'Bonjour  ');
    await page("get('redo').click()");
    assert.equal(await text(), 'Bonjour, ');
    await put('Bonjour  demain', 9);
    await type(',');
    assert.equal(await text(), 'Bonjour, demain');
    await put('C’est dit   ');
    await type('.');
    assert.equal(await text(), 'C’est dit. ');
    await put('Pourquoi ');
    await type('?');
    await type('!');
    assert.equal(await text(), 'Pourquoi\u202f?! ');
    await put('Il a dit');
    await type(':');
    assert.equal(await text(), 'Il a dit\u00a0: ');
    await put('Attends');
    for (let index = 0; index < 3; index++) await type('.');
    assert.equal(await text(), 'Attends… ');
    await put('j ');
    await type("'");
    await type(' ');
    await type('a');
    assert.equal(await text(), "j'a");
    for (const keyboard of ['azerty-direct', 'qwerty-direct']) {
      await put('J ');
      const signs = await page(`(() => {
        keyboardLayout = ${JSON.stringify(keyboard)};
        menuPage = 0;
        renderBoard();
        menuPage = availableBoardPages.at(-1);
        renderBoard();
        const punctuation = [...tiles.querySelectorAll('button[data-character]')]
          .filter(button => /^[.,'?]$/.test(button.dataset.character));
        punctuation.find(button => button.dataset.character === "'").click();
        return punctuation.map(button => button.dataset.character).join('');
      })()`);
      assert.equal(signs, ".,'?");
      assert.equal(await text(), "J'");
    }
    await page("keyboardLayout = 'alphabetical'; menuPage = 0; renderBoard();");
    await put('(');
    await type(' ');
    await type('demain');
    await type(' ');
    await type(')');
    assert.equal(await text(), '(demain) ');
    await put('dit');
    await type('«');
    await type('bonjour');
    await type('»');
    assert.equal(await text(), 'dit «\u00a0bonjour\u00a0» ');
    await put('12');
    await type(',');
    await type('5');
    assert.equal(await text(), '12,5');
    await put('14');
    await type(':');
    await type('30');
    assert.equal(await text(), '14:30');
    await put('https');
    for (const character of '://exemple.fr?q=ok') await type(character);
    assert.equal(await text(), 'https://exemple.fr?q=ok');
    await put('14');
    await type(':');
    await type(' ');
    assert.equal(await text(), '14\u00a0: ');
    await put('dit « Bonjour. » ');
    assert(await page('startsSentence()'));
    await put('M. ');
    assert.equal(await page('startsSentence()'), false);

    await page("get('automatic-punctuation').click()");
    await put('Bonjour ');
    await type(',');
    assert.equal(await text(), 'Bonjour ,');

    const bounds = () => page(`(() => {
      const dialog = get('settings').getBoundingClientRect();
      const grid = get('settings-panel-general');
      const style = getComputedStyle(grid);
      const panels = grid.parentElement;
      return { width: dialog.width, columns: style.gridTemplateColumns.split(' ').length,
        overflow: panels.scrollWidth > panels.clientWidth + 1 };
    })()`);
    await page("get('open-settings').click()");
    const wide = await bounds();
    assert(wide.width > 850 && wide.columns >= 2 && !wide.overflow, JSON.stringify(wide));
    await command('Emulation.setDeviceMetricsOverride', { width: 430, height: 480, deviceScaleFactor: 1, mobile: false });
    const narrow = await bounds();
    assert(narrow.width <= 430 && narrow.columns === 1 && !narrow.overflow, JSON.stringify(narrow));
    await page("get('fixed-menu').click(); get('settings').close(); resetTopMenuPointer();");
    await sleep(2200);
    assert(await page(`!get('top-menu').hidden &&
      get('message').getBoundingClientRect().top >= get('top-menu').getBoundingClientRect().bottom`));
    await page('location.reload()');
    await until(() => page("document.getElementById('fixed-menu')?.getAttribute('aria-checked') === 'true'"));
    assert.equal(await page("get('automatic-punctuation').getAttribute('aria-checked')"), 'false');
    await page("get('fixed-menu').click(); resetTopMenuPointer()");
    await until(() => page("get('top-menu').hidden"), 3500);
    console.log(JSON.stringify({ miseEnPageLarge: wide, miseEnPageCompacte: narrow, ponctuationEtMenu: true }));
  } else if (mode === 'delete-drafts') {
    await isolateDesktopPointer();
    await page(`loadSettings({ ...currentSettings(), flashEnabled: false, fixedMenu: true,
      dwellEnabled: true, dwellEntryDelay: 0, dwellDelay: 100 }); renderAccessSettings(); applyZoom();`);
    const pick = choice => page(`textSelector.value = ${JSON.stringify(choice)}; textSelector.dispatchEvent(new Event('change'));`);
    const draftsState = () => page(`({ active: activeDraftIndex, texts: drafts.map(draft => draft.value),
      options: [...textSelector.options].map(option => option.value), message: message.value })`);
    const open = async () => {
      await page("get('delete-draft').click()");
      await until(() => page("get('confirm-draft-deletion').open"));
    };
    const confirm = () => page("get('delete-draft-form').querySelector('[value=delete]').click()");
    const waitForClose = () => until(() => page("!get('confirm-draft-deletion').open"));
    assert.equal(await page("get('delete-draft').disabled"), true);
    await input('Premier brouillon.');
    await pick('new');
    await input('Brouillon à supprimer.');
    await pick('new');
    await input('Dernier brouillon.');
    await pick('1');
    await page("get('keep-drafts').click()");
    const before = await draftsState();

    await open();
    assert.equal(await page("get('delete-draft-title').textContent"), 'Supprimer le texte 2 ?');
    const cancelPoint = await page(`(() => {
      const {x, y, width, height} = get('delete-draft-form').querySelector('[value=cancel]').getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    })()`);
    await dispatchPointer('pointermove', cancelPoint);
    await waitForClose();
    assert.deepEqual(await draftsState(), before);

    await open();
    await page(`(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === draftStorageKey) throw new DOMException('Échec simulé');
        return set.call(this, key, value);
      };
      try { get('delete-draft-form').querySelector('[value=delete]').click(); }
      finally { Storage.prototype.setItem = set; }
    })()`);
    assert.equal(await page("get('confirm-draft-deletion').open && Boolean(get('delete-draft-error').textContent)"), true);
    assert.deepEqual(await draftsState(), before);
    await confirm();
    await waitForClose();
    const after = { active: 1, texts: ['Premier brouillon.', 'Dernier brouillon.'], options: ['0', '1', 'new'], message: 'Dernier brouillon.' };
    assert.deepEqual(await draftsState(), after);
    await page('location.reload()');
    await until(() => page("document.getElementById('message')?.value === 'Dernier brouillon.'"));
    assert.deepEqual(await draftsState(), after);

    await pick('0');
    await page("scanSpeed.value = '8000'; startScan(); setScanZone('menu'); restartScan();");
    await open();
    assert.equal(await page("get('confirm-draft-deletion').contains(scanTarget) && scanTarget.value === 'cancel'"), true);
    await page('advanceScan()');
    assert.equal(await page("scanTarget.value"), 'delete');
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await waitForClose();
    assert.deepEqual(await draftsState(), { active: 0, texts: ['Dernier brouillon.'], options: ['0', 'new'], message: 'Dernier brouillon.' });
    await page('stopScan()');
    await open();
    await confirm();
    await waitForClose();
    assert.deepEqual(await draftsState(), { active: 0, texts: [''], options: ['0', 'new'], message: '' });
    assert.equal(await page("get('delete-draft').disabled"), true);
    console.log('Suppression des brouillons vérifiée au survol et au balayage, avec annulation et reprise au démarrage.');
  } else if (mode === 'native-texts') {
    await until(() => page("get('suggestion-engine').options.length === 4 && !get('start-with-windows').disabled"));
    assert.equal(await page("get('settings-tab-general').getAttribute('aria-selected')"), 'true');
    assert(await page("get('settings-panel-general').contains(get('voice'))"));
    assert(await page("get('settings-panel-general').contains(get('beep-toggle'))"));
    assert.equal(await page("get('suggestion-engine').value"), 'windows');
    await input("je m'ap");
    const native = await completedSuggestions();
    assert(native.length > 0 && native.every(word => word.toLowerCase().startsWith('ap')));
    console.log(JSON.stringify({ moteurWindows: native.slice(0, 3) }));

    await page(`flashEnabled = false; dwellEnabled = false;
      get('clear').click();
      edit('Premier texte');
      get('active-text').value = 'new';
      get('active-text').dispatchEvent(new Event('change'));
      edit('Deuxième texte');
      get('clear').click();`);
    assert.equal(await page('message.value'), '');
    await page("get('undo').click()");
    assert.equal(await page('message.value'), 'Deuxième texte');
    await page("get('redo').click()");
    assert.equal(await page('message.value'), '');
    await page("get('undo').click()");
    await page(`get('active-text').value = '0';
      get('active-text').dispatchEvent(new Event('change'));
      get('keep-drafts').click();`);
    assert.equal(await page('message.value'), 'Premier texte');
    await page('location.reload()');
    await until(() => page("document.getElementById('keep-drafts')?.checked && document.getElementById('suggestion-engine')?.options.length === 4"));
    assert.equal(await page('message.value'), 'Premier texte');
    await page(`get('active-text').value = '1';
      get('active-text').dispatchEvent(new Event('change'));`);
    assert.equal(await page('message.value'), 'Deuxième texte');
    await page("get('start-full-screen').click()");
    await until(() => page("get('start-full-screen').checked"));

    const entries = await page("Array.from(get('suggestion-engine').options, option => option.textContent)");
    assert(entries[1].includes('491') && entries[2].includes('1,12'));
    await page(`get('suggestion-engine').value = '1.5b';
      get('suggestion-engine').dispatchEvent(new Event('change'));`);
    assert.equal(await page("get('remove-model').hidden"), false);
    await page("get('compute-mode').querySelector('[data-mode=cpu]').click()");
    await input("je m'ap");
    await until(() => page("get('compute-status').dataset.active === 'cpu'"), 50_000);
    await page("get('remove-model').click()");
    await until(() => page("!get('download-model').hidden && get('model-status').textContent.includes('effacé')"), 10_000);
    assert((await completedSuggestions()).length > 0);
    console.log('Textes indépendants, rétablissement, reprise après rechargement et retrait du modèle vérifiés.');
  } else if (mode === 'fresh-message') {
    const composer = await page(`(() => {
      const field = document.querySelector('#message');
      return {
        value: field.value, defaultValue: field.defaultValue,
        placeholder: field.placeholder, canRead: !document.querySelector('#speak').disabled,
        canCopy: !document.querySelector('#copy-message').disabled,
      };
    })()`);
    assert.deepEqual(composer, { value: '', defaultValue: '', placeholder: 'Écris ici…', canRead: false, canCopy: false });
    const config = await page('currentSettings()');
    assert.equal(config.beepEnabled, false);
    assert.equal(config.dwellDelay, 1000);
    assert.equal(config.suggestionMinimum, 0);
    assert.equal(config.suggestionLimit, 7);
    assert.equal(config.suggestionHeight, 80);
    assert.equal(config.suggestionMinWidth, 128);
    assert.equal(config.suggestionDwellDelay, 2000);
    assert.equal(config.computeMode, 'gpu');
    assert.equal(config.keyboardLayout, 'azerty-direct');
    assert.equal(config.darkMode, true);
    assert.equal(config.zoomPercent, 80);
    const firstSuggestions = await completedSuggestions();
    assert.equal(firstSuggestions.length, 7);
    const centered = await page(`[...document.querySelectorAll('button:not(#accept-phrase):not(.phrase-option-track button:last-child)')]
      .every(button => getComputedStyle(button).textAlign === 'center')`);
    assert(centered);
    assert.equal(await page('get("open-documentation").getAttribute("aria-label")'), 'Documentation');
    await page('get("open-about").click()');
    const about = await until(async () => {
      const data = await page(`({
        email: get('about-email').textContent, version: get('about-version').textContent,
        date: get('about-build-date').textContent, visible: get('about').open,
      })`);
      return data.visible && data.date !== '—' ? data : null;
    });
    assert.equal(about.email, 'gaetanof@gmail.com');
    assert.match(about.version, /^\d+\.\d+\.\d+$/);
    assert.match(about.date, /^\d{1,2} [\p{L}]+ \d{4}$/u);
    console.log(JSON.stringify({ about, suggestions: firstSuggestions.length }));
  } else if (mode === 'standalone') {
    await input("je m'ap");
    assert.deepEqual(await suggestions(), []);
    assert.match(await page('document.querySelector("#suggestion-status").textContent'), /application Windows/);
    console.log('La page HTML indique que le modèle est disponible dans l’application Windows.');
  } else if (mode === 'compute' || mode === 'compute-fallback') {
    async function selectCompute(value) {
      await page(`(() => {
        document.querySelector('#open-settings').click();
        document.querySelector('#settings-tab-suggestions').click();
        document.querySelector('#compute-mode [data-mode="${value}"]').click();
        document.querySelector('#settings button[type=submit]').click();
      })()`);
    }

    async function device(expected) {
      return until(async () => {
        const status = await page(`(() => {
          const element = document.querySelector('#compute-status');
          return {active: element.dataset.active, label: element.textContent};
        })()`);
        if (status.label.includes('Moteur CamemBERTv2 indisponible')) throw new Error(status.label);
        return status.active === expected ? status : null;
      }, 65_000);
    }

    const cpu = await device('cpu');
    assert.match(cpu.label, /CPU utilisé/);
    await input("je m'ap");
    assert((await completedSuggestions()).includes('appelle'));
    console.log(cpu.label);

    await selectCompute('gpu');
    const requested = await page(`JSON.parse(localStorage.getItem('parole-libre.v1')).computeMode`);
    assert.equal(requested, 'gpu');
    const active = await device(mode === 'compute' ? 'gpu' : 'cpu');
    if (mode === 'compute') {
      assert.match(active.label, /GPU utilisé.*DirectML/);
      console.log(active.label);
    } else {
      assert.match(active.label, /GPU indisponible.*CPU utilisé/);
      console.log(active.label);
    }
    await input('je n’y cro');
    assert((await completedSuggestions()).includes('crois'));
    await selectCompute('cpu');
    const restored = await device('cpu');
    assert.doesNotMatch(restored.label, /GPU indisponible/);
    console.log('Complétion vérifiée après le changement de moteur et retour au CPU confirmé.');
  } else if (mode === 'compare') {
    async function setSort(sort) {
      await page(`(() => {
        document.querySelector('#open-settings').click();
        document.querySelector('#settings-tab-suggestions').click();
        document.querySelector('#suggestion-sort [data-sort="${sort}"]').click();
        document.querySelector('#settings button[type=submit]').click();
      })()`);
    }

    let distinct = 0;
    for (const [index, text] of ["je m'ap", "je n’y cro", "J’ai besoin d’un mé", "je me sou"].entries()) {
      const start = index % 2 === 0 ? 'context' : 'frequency';
      await setSort(start);
      await input(text);
      const first = await completedSuggestions();
      const requestId = await page('activeSuggestionRequest.id');
      await setSort(start === 'context' ? 'frequency' : 'context');
      const second = await suggestions();
      assert.equal(await page('activeSuggestionRequest.id'), requestId);
      const [context, frequency] = start === 'context' ? [first, second] : [second, first];
      assert.deepEqual([...context].sort(), [...frequency].sort());
      const expected = await page(`activeSuggestionRequest.frequency.filter(word => ${JSON.stringify(context)}.includes(word))`);
      assert.deepEqual(frequency, expected);
      if (context.some((word, position) => word !== frequency[position])) distinct += 1;
      console.log(JSON.stringify({ text, context: context.slice(0, 5), frequency: frequency.slice(0, 5) }));
    }
    assert(distinct > 0);
  } else if (mode === 'model') {
    await input("je m'ap");
    const first = await completedSuggestions();
    console.log(JSON.stringify({ text: "je m'ap", suggestions: first }));
    assert(first.includes('appelle'));

    for (const [text, expected] of [['je vais mang', 'manger'], ['j’ai mang', 'mangé']]) {
      await input(text);
      const labels = await completedSuggestions();
      const expectedCount = await page('Math.min(suggestionLimit, activeSuggestionRequest.ranked.length)');
      assert.equal(labels.length, expectedCount);
      console.log(JSON.stringify({ text, suggestions: labels }));
      assert(labels.includes(expected));
    }

    await input('je me sou');
    await sleep(240);
    await input('je n’y cro');
    const next = await completedSuggestions();
    assert(next.includes('crois'));
    assert(next.every(word => word.startsWith('cro')));
    console.log('Le modèle classe aussi le nouveau contexte et annule la demande précédente.');
    await input('intelligence ar');
    assert.equal((await completedSuggestions())[0], 'artificielle');
    await page(`document.querySelector('#suggestion-minimum [data-letters="1"]').click()`);
    await input('intelligence a');
    const contextual = await completedSuggestions();
    assert.equal(contextual[0], 'artificielle');
    assert.equal(contextual.length, 10);
    console.log(JSON.stringify({ text: 'intelligence a', suggestions: contextual }));
  } else if (mode === 'access-options') {
    await isolateDesktopPointer();
    await page('flashEnabled = false');
    const shiftButton = '#shift-key';
    const shiftMode = () => page(`document.querySelector('${shiftButton}').dataset.mode`);
    const draft = () => page('document.querySelector("#message").value');
    const open = () => page(`(() => {
      document.querySelector('#open-settings').click();
      document.querySelector('#settings-tab-suggestions').click();
    })()`);
    const close = () => page(`document.querySelector('#settings button[type=submit]').click()`);
    const click = selector => page(`document.querySelector(${JSON.stringify(selector)}).click()`);

    await open();
    assert.equal(await page('get("suggestion-height").valueAsNumber'), 36);
    await page(`(() => {
      const height = document.querySelector('#suggestion-height');
      height.value = '73';
      height.dispatchEvent(new Event('change'));
    })()`);
    await click('#suggestion-height-more');
    await click('#suggestion-height-less');
    await click('#suggestion-minimum [data-letters="0"]');
    await close();
    const initial = await completedSuggestions();
    assert(initial.length > 0);
    assert(Math.abs((await page('get("suggestions").firstElementChild.getBoundingClientRect().height')) - 73) < .5);
    const preferences = await page(`JSON.parse(localStorage.getItem('parole-libre.v1'))`);
    assert.equal(preferences.suggestionHeight, 73);
    assert.equal(preferences.suggestionMinimum, 0);
    const cookie = await page(`readSavedObject(readCookies().get(settingsCookieName), true)`);
    assert.equal(cookie.suggestionHeight, 73);
    assert.equal(cookie.suggestionMinimum, 0);
    const layout = await page(`(() => {
      const { left, right } = document.querySelector('.layout').getBoundingClientRect();
      return { left, right: document.documentElement.clientWidth - right };
    })()`);
    assert(Math.abs(layout.left - 6) < 1 && Math.abs(layout.right - 6) < 1);
    await input('Je vais ');
    const proposed = await completedSuggestions();
    await click('#suggestions button');
    assert.equal(await draft(), 'Je vais ' + proposed[0] + ' ');
    await input('Bonjour.');
    const afterPeriod = await completedSuggestions();
    await click('#suggestions button');
    assert.equal(await draft(), 'Bonjour. ' + afterPeriod[0] + ' ');
    await input('Je vais déjà partir', 8);
    assert.deepEqual(await suggestions(), []);

    await open();
    await click('#suggestion-minimum [data-letters="2"]');
    await close();
    await input('texte ');
    await click(shiftButton);
    assert.equal(await shiftMode(), 'once');
    await click('#tiles [data-action=group][data-value="0"]');
    assert.equal(await page('document.querySelector("#tiles [data-character=a]").textContent'), 'A');
    await click('#tiles [data-character=a]');
    assert.equal(await draft(), 'texte A');
    assert.equal(await shiftMode(), 'off');
    await click(shiftButton);
    await click(shiftButton);
    assert.equal(await shiftMode(), 'locked');
    await click('#tiles [data-action=group][data-value="0"]');
    await click('#tiles [data-character=a]');
    await click('#tiles [data-action=group][data-value="0"]');
    await click('#tiles [data-character=b]');
    assert.equal(await draft(), 'texte AAB');
    assert.equal(await shiftMode(), 'locked');
    await click(shiftButton);
    assert.equal(await shiftMode(), 'off');

    await page(`(() => {
      const layout = document.querySelector('#keyboard-layout');
      layout.value = 'azerty';
      layout.dispatchEvent(new Event('change'));
    })()`);
    await click(shiftButton);
    await click('#tiles [data-action=group][data-value="3"]');
    await click('#tiles [data-character="&"]');
    assert.equal(await draft(), 'texte AAB1');
    assert.equal(await shiftMode(), 'off');

    await page(`(() => {
      get('shift-key').scrollIntoView({block: 'nearest', inline: 'nearest'});
      repeatMode = 'off';
      dwellEnabled = true;
      dwellDelay = 650;
      flashEnabled = false;
    })()`);
    const center = await page(`(() => {
      const {x, y, width, height} = document.querySelector('#shift-key').getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    })()`);
    assert.equal(await page(`document.elementFromPoint(${center.x}, ${center.y})?.closest('button')?.id`), 'shift-key', JSON.stringify(center));
    const move = point => dispatchPointer('pointermove', point);
    await move({ x: 2, y: 88 });
    await move(center);
    assert.equal(await page('dwellTarget === shiftKey'), true);
    await until(async () => await shiftMode() === 'once', 6000);
    await until(async () => await shiftMode() === 'locked', 6000);
    await move({ x: 2, y: 88 });
    await move(center);
    await until(async () => await shiftMode() === 'off', 6000);
    await move({ x: 2, y: 88 });
    await page('dwellEnabled = false');
    await move(center);
    await dispatchPointer('pointerdown', center, 1);
    try {
      assert.equal(await shiftMode(), 'once');
      await until(async () => await shiftMode() === 'locked', 6000);
    } finally {
      await dispatchPointer('pointerup', center);
    }
    assert.equal(await shiftMode(), 'locked');
    console.log(JSON.stringify({ hauteurPx: 73, margePx: layout, auDemarrage: initial[0], apresJeVais: proposed[0] }));
    console.log('Maj testée au clic, au survol prolongé, au clic maintenu et sur un symbole AZERTY.');
  } else if (mode === 'suggestion-controls') {
    const click = selector => page(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const draft = () => page('get("message").value');
    const move = point => dispatchPointer('pointermove', point);
    const away = () => move({ x: 2, y: 88 });
    async function hover(selector) {
      await away();
      const point = await page(`(async () => {
        const element = document.querySelector(${JSON.stringify(selector)});
        element.scrollIntoView({block: 'center', inline: 'nearest'});
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const {x, y, width, height} = element.getBoundingClientRect();
        return {x: x + width / 2, y: y + height / 2};
      })()`);
      await move(point);
      return page(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (dwellTarget !== element) throw new Error('Survol inactif pour ' + element.textContent);
        return dwellProgress.effect.getTiming().duration + 'ms';
      })()`);
    }

    await isolateDesktopPointer();
    await page('flashEnabled = false; applyZoom();');
    await click('#open-settings');
    await click('#dwell-more');
    await click('#settings-tab-suggestions');
    await click('#suggestion-dwell-less');
    await page(`(() => {
      const width = get('suggestion-min-width');
      width.value = '173';
      width.dispatchEvent(new Event('change'));
    })()`);
    await click('#suggestion-min-width-more');
    await click('#suggestion-min-width-less');
    await click('#settings button[type=submit]');
    const [mainDelay, suggestionsDelay] = await page('[dwellDelay, suggestionDwellDelay]');
    assert.deepEqual([mainDelay, suggestionsDelay], [1100, 900]);

    await input('intelligence ar');
    const words = await completedSuggestions();
    assert.equal(words[0], 'artificielle');
    const width = await page('get("suggestions").firstElementChild.getBoundingClientRect().width');
    assert(Math.abs(width - 173) < .05);
    assert.equal(await hover('#suggestions button:first-child'), '900ms');
    await until(async () => (await draft()) === 'intelligence artificielle ', 4000);

    assert.equal(await hover('#tiles [data-action=group]'), '1100ms');
    await until(() => page('activeGroup === 0'));
    assert.equal(await hover('#tiles [data-character=a]'), '1100ms');
    await until(async () => (await draft()).endsWith(' a'));
    await away();

    const scale = await page('devicePixelRatio');
    const zoomedTo = percent => until(async () => Math.abs((await page('devicePixelRatio')) / scale - percent / 100) < .005);
    await click('#open-zoom');
    assert.deepEqual(await page(`(() => {
      const slider = get('zoom-slider');
      return [slider.type, slider.min, slider.max, slider.step, slider === document.activeElement];
    })()`), ['range', '50', '200', '2', true]);

    const drag = await page(`(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const {x, y, width, height} = get('zoom-slider').getBoundingClientRect();
      return {from: {x: x + width * .34, y: y + height / 2}, to: {x: x + width * .68, y: y + height / 2}};
    })()`);
    assert.equal(await page(`document.elementFromPoint(${drag.from.x}, ${drag.from.y})?.id`), 'zoom-slider');
    await page('window.allowTestMouse = true');
    let draggedZoom;
    try {
      await command('Input.dispatchMouseEvent', {type: 'mouseMoved', ...drag.from});
      await command('Input.dispatchMouseEvent', {type: 'mousePressed', ...drag.from, button: 'left', buttons: 1, clickCount: 1});
      const pressedZoom = await page('get("zoom-slider").valueAsNumber');
      await command('Input.dispatchMouseEvent', {type: 'mouseMoved', ...drag.to, button: 'left', buttons: 1});
      draggedZoom = await page(`(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return get('zoom-slider').valueAsNumber;
      })()`);
      assert(draggedZoom > pressedZoom && draggedZoom % 2 === 0,
        JSON.stringify({ pressedZoom, draggedZoom }));
      assert.equal(await page('get("zoom-value").value'), `${draggedZoom} %`);
      assert.equal(await page('zoomPercent'), 100);
    } finally {
      await command('Input.dispatchMouseEvent', {type: 'mouseReleased', ...drag.to, button: 'left', buttons: 0, clickCount: 1});
      await page('window.allowTestMouse = false');
    }
    await zoomedTo(draggedZoom);
    for (const percent of [50, 52, 198, 200, 130]) {
      await page(`get('zoom-slider').valueAsNumber = ${percent}; get('zoom-slider').dispatchEvent(new Event('change'));`);
      await zoomedTo(percent);
      assert.equal(await page('get("open-zoom").getAttribute("aria-label")'), `Zoom ${percent} %`);
      assert.equal(await page('get("zoom-slider").getAttribute("aria-valuetext")'), `${percent} %`);
      assert.deepEqual(await page('[get("zoom-less").disabled, get("zoom-more").disabled]'), [percent === 50, percent === 200]);
    }
    await click('#zoom-more');
    await zoomedTo(132);
    await page(`get('zoom-slider').focus()`);
    for (const type of ['keyDown', 'keyUp']) {
      await command('Input.dispatchKeyEvent', {type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39});
    }
    await zoomedTo(134);
    await click('#zoom-less');
    await zoomedTo(132);
    assert.equal(await page('get("zoom").open'), true);
    await click('#zoom button[type=submit]');
    const stored = await page(`readSavedObject(readCookies().get(settingsCookieName), true)`);
    assert.equal(stored.suggestionMinWidth, 173);
    assert.equal(stored.suggestionDwellDelay, 900);
    assert.equal(stored.zoomPercent, 132);
    await page('loadSettings({...currentSettings(), zoomPercent: 125})');
    assert.equal(await page('zoomPercent'), 126);
    await page('location.reload()');
    await until(() => page('document.querySelector("#open-zoom")?.getAttribute("aria-label") === "Zoom 132 %"'));
    assert.equal(await page('get("zoom-slider").valueAsNumber'), 132);
    assert.equal(await page('get("suggestion-min-width").valueAsNumber'), 173);
    assert.equal(await page('suggestionDwellDelay'), 900);
    console.log(JSON.stringify({ largeurPx: width, delaiClavierMs: mainDelay,
      delaiSuggestionsMs: suggestionsDelay, zoomsTestes: [draggedZoom, 50, 52, 198, 200, 130, 132, 134] }));
  } else if (mode === 'phrases') {
    const click = selector => page(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const optionRow = index => `#phrase-suggestion-options .phrase-option:nth-child(${index + 1})`;
    const options = () => page(`[...document.querySelectorAll('#phrase-suggestion-options .phrase-option')].map(row => row.getAttribute('aria-label'))`);
    async function phraseResults(expected) {
      return until(async () => {
        const status = await page('get("phrase-suggestion-status").textContent');
        if (status.includes('indisponible') || status.includes('Aucune')) throw new Error(status);
        const phrases = await options();
        return (expected === undefined ? phrases.length > 0 : phrases.length === expected) ? phrases : null;
      }, 65_000);
    }

    assert.equal(await page('get("fixed-phrase-panel").hidden'), true);
    assert.equal(await page('get("phrase-suggestion-limit").valueAsNumber'), 20);
    await until(() => page('get("compute-status").dataset.active === "cpu"'));
    assert.equal(await page('get("sequence-words").childElementCount'), 0);
    await isolateDesktopPointer();
    await page('flashEnabled = false');
    await click('#fixed-phrase-suggestions');
    await input('Je vais mang');
    const started = Date.now();
    const results = await phraseResults(20);
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    assert.equal(new Set(results).size, 20);
    assert(results.every(label => /^Je vais mang/i.test(label) && !/[.!?…]/u.test(label)));
    assert(results.some(label => /^Je vais manger\b/i.test(label)));
    assert(!results.some(label => /\bde la$/u.test(label)));
    const phraseActions = await page(`scanItems('phrases').filter(button => get('phrase-suggestion-options').contains(button))
      .map(button => button.dataset.action)`);
    assert.deepEqual([...new Set(phraseActions)], ['insert-phrase-prefix']);
    assert.equal(phraseActions.length, await page(`get('phrase-suggestion-options').querySelectorAll('.phrase-option:not([hidden]) button').length`));
    console.log(JSON.stringify({ saisie: 'Je vais mang', nombre: results.length, exemples: results.slice(0, 5),
      calculMs: Date.now() - started }));
    await click('#phrase-scroll-down');
    assert.equal(await page('phrasePage'), 1);
    assert.equal(await page('get("phrase-suggestion-options").firstElementChild.hidden'), true);
    const choice = results.findIndex(label => /^Je vais manger \S+ \S+$/u.test(label));
    assert(choice >= 0);
    await showPhraseOption(choice);
    const directTrack = `${optionRow(choice)} .phrase-option-track`;
    const [dragStart, dragEnd] = await page(`(async () => {
      const track = document.querySelector(${JSON.stringify(directTrack)});
      track.scrollIntoView({block: 'nearest'});
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return [...track.querySelectorAll('button')].map(button => {
        const {x, y, width, height} = button.getBoundingClientRect();
        return {x: x + width / 2, y: y + height / 2};
      });
    })()`);
    await page('window.allowTestMouse = true');
    try {
      await command('Input.dispatchMouseEvent', {type: 'mousePressed', ...dragStart, button: 'left', buttons: 1, clickCount: 1});
      await command('Input.dispatchMouseEvent', {type: 'mouseMoved', ...dragEnd, buttons: 1});
      assert.equal(await page(`document.querySelectorAll(${JSON.stringify(`${directTrack} .is-previewed`)}).length`), 2);
      assert.equal(await page('get("message").value'), 'Je vais mang');
      await command('Input.dispatchMouseEvent', {type: 'mouseReleased', ...dragEnd, button: 'left', buttons: 0, clickCount: 1});
    } finally {
      await page('window.allowTestMouse = false');
    }
    const partial = results[choice].split(' ').slice(0, 4).join(' ') + ' ';
    assert.equal(await page('get("message").value'), partial);
    assert.equal(await page('get("sequence-preview").value'), results[choice].split(' ').at(-1));
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    assert.equal(await page('activePhraseRequest.value'), partial);
    const updated = await phraseResults();
    assert(updated.every(phrase => phrase.startsWith(partial)));
    await dispatchPointer('pointermove', dragEnd);
    assert.equal(await page('dwellTarget'), null);
    assert.equal(await page('get("message").value'), partial);
    const [mainFont, proposedFont] = await page(`[
      getComputedStyle(get('message')).fontSize,
      getComputedStyle(get('phrase-suggestion-options').querySelector('button')).fontSize,
    ]`);
    assert.equal(proposedFont, mainFont);
    const lastWord = await page(`(() => {
      const button = document.querySelector(${JSON.stringify(`${optionRow(0)} button:last-child`)});
      button.scrollIntoView({block: 'nearest', inline: 'nearest'});
      const {x, y, width, height} = button.getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    })()`);
    await page('window.allowTestMouse = true');
    try {
      await command('Input.dispatchMouseEvent', {type: 'mousePressed', ...lastWord, button: 'left', buttons: 1, clickCount: 1});
      await command('Input.dispatchMouseEvent', {type: 'mouseReleased', ...lastWord, button: 'left', buttons: 0, clickCount: 1});
    } finally {
      await page('window.allowTestMouse = false');
    }
    assert.equal(await page('get("message").value'), updated[0] + ' ');
    assert.equal(await page('activePhraseRequest.value'), updated[0] + ' ');
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    assert.equal(await page('get("sequence-words").childElementCount'), 0);
    await page(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    await click('#undo');
    assert.equal(await page('get("message").value'), partial);
    await click('#undo');
    assert.equal(await page('get("message").value'), 'Je vais mang');

    await click('#open-settings');
    await click('#settings-tab-suggestions');
    await page(`(() => {
      const field = get('phrase-suggestion-limit');
      field.value = '4';
      field.dispatchEvent(new Event('change'));
    })()`);
    await click('#settings button[type=submit]');
    const written = await page('readSavedObject(readCookies().get(settingsCookieName), true).phraseSuggestionLimit');
    assert.equal(written, 4);
    await input('Je vais par');
    const typed = 'Bonjour. Intelligence a';
    const rest = '. Merci.';
    await input(typed + rest, typed.length);
    const afterEdit = await phraseResults(4);
    assert(afterEdit.every(label => /^Intelligence a/i.test(label) && !/[.!?…]/u.test(label)));
    assert(!afterEdit.includes('Intelligence artificielle est'));
    const hoverWord = `${optionRow(0)} button:last-child`;
    const firstOption = await page(`(() => {
      const {x, y, width, height} = document.querySelector(${JSON.stringify(hoverWord)}).getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    })()`);
    await dispatchPointer('pointermove', { x: 2, y: 88 });
    await dispatchPointer('pointermove', firstOption);
    assert(await page(`dwellTarget === document.querySelector(${JSON.stringify(hoverWord)})`));
    const afterHover = 'Bonjour. ' + afterEdit[0] + rest;
    await until(async () => (await page('get("message").value')) === afterHover);
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    assert.equal(await page('activePhraseRequest.value'), afterHover);
    await click('#open-settings');
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    await page('location.reload()');
    await until(() => page('document.querySelector("#phrase-suggestion-limit")?.valueAsNumber === 4'));
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    console.log(JSON.stringify({ saisie: 'Bonjour. Intelligence a', nombre: afterEdit.length, exemples: afterEdit }));
    await input('Je vais manger');
    const fullWordResults = await phraseResults(4);
    const insertChoice = fullWordResults.findIndex(label => /^Je vais manger(?: |$)/u.test(label));
    assert(insertChoice >= 0);
    await showPhraseOption(insertChoice);
    await click(`${optionRow(insertChoice)} button:last-child`);
    assert.equal(await page('get("message").value'), fullWordResults[insertChoice] + ' ');
    assert.equal(await page('get("sequence-words").childElementCount'), 0);
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    await click('#undo');
    assert.equal(await page('get("message").value'), 'Je vais manger');
    await click('#suggestion-auto-space');
    assert.equal(await page('get("suggestion-auto-space").getAttribute("aria-checked")'), 'false');
    await input('Il f');
    await page(`(() => {
      clearTimeout(phraseTimer);
      showPhraseResults({id: activePhraseRequest.id, status: 'ready', words: [
        'faut l’ouvrir.', 'faut l’ouvrir ?', 'faut attendre\u202f!', 'faut aller là-bas…',
      ]});
    })()`);
    assert.deepEqual(await options(), ['Il faut l’ouvrir', 'Il faut attendre', 'Il faut aller là-bas']);
    await click(`${optionRow(0)} button:last-child`);
    assert.equal(await page('get("message").value'), 'Il faut l’ouvrir');
  } else if (mode === 'fixed-phrases') {
    const click = id => page(`get(${JSON.stringify(id)}).click()`);
    const setField = (id, value, event) => page(`(() => {
      const field = get(${JSON.stringify(id)});
      field.value = ${JSON.stringify(value)};
      field.dispatchEvent(new Event(${JSON.stringify(event)}, {bubbles: true}));
    })()`);
    const openSuggestionsSettings = async () => {
      await click('open-settings');
      await click('settings-tab-suggestions');
    };
    const closeSettings = () => page(`get('settings').querySelector('button[type="submit"]').click()`);
    const readLayout = () => page(`(() => {
      const board = get('board').getBoundingClientRect();
      const panel = get('fixed-phrase-panel').getBoundingClientRect();
      return { topDifference: panel.top - board.top, gap: panel.left - board.right,
        share: board.width / (board.width + panel.width), panelHeight: panel.height };
    })()`);
    await isolateDesktopPointer();
    assert.equal(await page('get("fixed-phrase-panel").hidden'), true);
    assert.equal(await page(`get('open-phrase-suggestions') === null && get('phrase-separator').hidden &&
      get('suggestion-sequence').getClientRects().length === 0`), true);
    await input('Je vais mang');
    assert.equal(await page('activePhraseRequest'), null);
    await openSuggestionsSettings();
    await setField('phrase-suggestion-limit', '4', 'change');
    await click('fixed-phrase-suggestions');
    await setField('phrase-split', '55', 'input');
    await setField('phrase-split', '55', 'change');
    await setField('phrase-gap', '36', 'change');
    await closeSettings();
    assert.equal(await page(`!get('fixed-phrase-panel').hidden && get('phrase-suggestion-menu').parentElement === get('fixed-phrase-panel')`), true);
    assert.equal(await page(`get('suggestion-sequence').parentElement === get('fixed-phrase-panel')`), true);
    assert.equal(await page(`get('suggestion-sequence').hidden`), true);
    const split = await readLayout();
    assert(Math.abs(split.topDifference) < 1 && Math.abs(split.gap - 36) < 1 && Math.abs(split.share - .55) < .01);
    assert(split.panelHeight > 160);
    const point = await page(`(() => {
      const separator = get('phrase-separator');
      separator.scrollIntoView({block: 'start', inline: 'nearest'});
      const rect = separator.getBoundingClientRect();
      const area = get('board-area').getBoundingClientRect();
      return {x: rect.x + rect.width / 2, y: Math.max(0, rect.y) + 24, distance: Math.round((area.width - 36) / 10)};
    })()`);
    const start = {x: point.x, y: point.y};
    const end = {x: point.x + point.distance, y: point.y};
    assert.equal(await page(`document.elementFromPoint(${point.x}, ${point.y})?.id`), 'phrase-separator');
    await page('window.allowTestMouse = true');
    try {
      await command('Input.dispatchMouseEvent', {type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1});
      assert.equal(await page('Boolean(phraseResize)'), true);
      await command('Input.dispatchMouseEvent', {type: 'mouseMoved', ...end, buttons: 1});
      await command('Input.dispatchMouseEvent', {type: 'mouseReleased', ...end, button: 'left', buttons: 0, clickCount: 1});
    } finally {
      await page('window.allowTestMouse = false');
    }
    assert.equal(await page('get("phrase-separator").getAttribute("aria-valuenow")'), '65');
    assert(Math.abs((await readLayout()).share - .65) < .01);
    assert.equal(await page(`readSavedObject(readCookies().get(settingsCookieName), true).phraseKeyboardShare`), 65);
    await page(`get('phrase-separator').dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true}))`);
    assert.equal(await page('get("phrase-separator").getAttribute("aria-valuenow")'), '64');
    await until(() => page(`get('phrase-suggestion-options').children.length === 4`), 65_000);
    const requestId = await page('activePhraseRequest.id');
    assert.equal(await page(`get('phrase-suggestion-options').querySelector('.phrase-option-prefix').textContent`), 'Je vais');
    const phraseRows = await page(`Array.from(get('phrase-suggestion-options').children, row => {
      const track = row.firstElementChild;
      const words = track.querySelector('.sequence-words');
      const left = row.getBoundingClientRect().left + row.clientLeft + parseFloat(getComputedStyle(row).paddingLeft);
      return {offset: row.hidden ? 0 : track.getBoundingClientRect().left - left, wraps: getComputedStyle(words).flexWrap === 'wrap',
        text: Array.from(words.children, child => child.textContent).join(' '), label: row.getAttribute('aria-label')};
    })`);
    assert(phraseRows.every(row => Math.abs(row.offset) < 1 && row.wraps && row.text === row.label &&
      /^Je vais mang/i.test(row.text) && !/[.!?…]/u.test(row.text)));
    await openSuggestionsSettings();
    await click('show-phrase-context');
    assert.equal(await page('activePhraseRequest.id'), requestId);
    assert.equal(await page(`get('phrase-suggestion-options').querySelector('.phrase-option-prefix') === null`), true);
    assert.match(await page(`get('phrase-suggestion-options').firstElementChild.getAttribute('aria-label')`), /^mang/i);
    await setField('configuration-select', 'new', 'change');
    await setField('configuration-name', 'Colonnes', 'input');
    await click('save-configuration');
    const saved = await page(`readSavedObject(readCookies().get(configurationCookiePrefix + activeConfiguration), true).settings`);
    assert.equal(saved.fixedPhrasesEnabled, true);
    assert.equal(saved.showPhraseContext, false);
    assert.equal(saved.phraseKeyboardShare, 64);
    assert.equal(saved.phrasePanelGap, 36);
    await closeSettings();
    assert.equal(await page(`scanItems('phrases').some(button => button.dataset.action === 'insert-phrase-prefix')`), true);
    await page(`setScanZone('keyboard'); setScanZone(null); get('message').click();
      document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));`);
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    const rowIndex = await page(`Array.from(get('phrase-suggestion-options').children)
      .findIndex(row => row.querySelector('[data-count="2"]'))`);
    assert(rowIndex >= 0);
    await showPhraseOption(rowIndex);
    const chosen = await page(`(() => {
      const row = get('phrase-suggestion-options').children[${rowIndex}];
      const text = row.getAttribute('aria-label');
      const first = row.querySelector('button');
      first.click();
      return {text, first: first.textContent};
    })()`);
    assert.equal(await page('get("message").value'), 'Je vais ' + chosen.first + ' ');
    assert.equal(await page('get("suggestion-sequence").hidden'), false);
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    await click('accept-phrase');
    assert.equal(await page('get("message").value'), 'Je vais ' + chosen.text + ' ');
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    assert.equal(await page('activePhraseRequest.value'), 'Je vais ' + chosen.text + ' ');
    await page('location.reload()');
    await until(() => page(`Boolean(document.querySelector('#fixed-phrase-panel:not([hidden]) #phrase-suggestion-menu')) &&
      document.querySelector('#phrase-gap')?.valueAsNumber === 36`));
    assert.equal(await page(`get('show-phrase-context').getAttribute('aria-checked')`), 'false');
    assert.equal(await page(`get('phrase-separator').getAttribute('aria-valuenow')`), '64');
    await openSuggestionsSettings();
    await click('fixed-phrase-suggestions');
    await closeSettings();
    assert.equal(await page(`get('fixed-phrase-panel').hidden && get('phrase-separator').hidden &&
      get('suggestion-sequence').getClientRects().length === 0 && scanPhraseZone.hidden && activePhraseRequest === null`), true);
    assert.equal(await page(`get('phrase-suggestion-options').childElementCount`), 0);
    console.log(JSON.stringify({ panneauFixe: true, clavier: '64 %', espace: 36, contexteMasqué: true }));
  } else if (mode === 'sequence') {
    await isolateDesktopPointer();
    const preview = () => page('document.querySelector("#sequence-preview").value');
    const draft = () => page('document.querySelector("#message").value');
    const accept = () => page('document.querySelector("#accept-sequence").click()');
    const moveAway = () => dispatchPointer('pointermove', { x: 2, y: 88 });
    const point = () => page(`(() => {
      const {x, y, width, height} = document.querySelector('#accept-sequence').getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    })()`);
    async function prepare(text, words) {
      await input(text);
      await page(`cancelPhraseRequest(); setSuggestionSequence(${JSON.stringify(words)}, { leading: ' ', trailing: '' });`);
      return words;
    }

    assert.equal(await page('get("sequence-track").getBoundingClientRect().height'), 0);
    await page(`get('fixed-phrase-suggestions').click(); get('suggestion-auto-space').click();`);
    const words = await prepare('Une', ['suite', 'de', 'mots']);
    await accept();
    assert.equal(await draft(), 'Une ' + words[0]);
    assert.equal(await preview(), words.slice(1).join(' '));
    await accept();
    assert.equal(await draft(), 'Une ' + words.slice(0, 2).join(' '));
    await accept();
    assert.equal(await draft(), 'Une ' + words.join(' '));
    assert.equal(await preview(), '');
    assert.equal(await page('get("sequence-words").childElementCount'), 0);
    assert.equal(await page('get("sequence-track").getBoundingClientRect().height'), 0);

    await page(`(() => {
      repeatMode = 'continuous';
      repeatDelay = 600;
      repeatInterval = 300;
      dwellEnabled = true;
      suggestionDwellDelay = 500;
      renderAccessSettings();
      renderSuggestionLimits();
      suggestionAutoSpace = true;
    })()`);
    const hoverWords = await prepare('Je vais', ['manger', 'du', 'pain']);
    await moveAway();
    await dispatchPointer('pointermove', await point());
    await until(async () => (await draft()) === 'Je vais ' + hoverWords[0] + ' ');
    await until(async () => (await draft()) === 'Je vais ' + hoverWords.join(' ') + ' ');
    assert.equal(await preview(), '');
    await moveAway();
    await page('dwellEnabled = false');
    const clickWords = await prepare('Je suis', ['heureux', 'de', 'venir']);
    const center = await point();
    await dispatchPointer('pointermove', center);
    await dispatchPointer('pointerdown', center, 1);
    try {
      await until(async () => (await draft()) === 'Je suis ' + clickWords[0] + ' ');
      await until(async () => (await draft()) === 'Je suis ' + clickWords.join(' ') + ' ');
    } finally {
      await dispatchPointer('pointerup', center);
    }
    assert.equal(await preview(), '');
    await moveAway();
    await prepare('Je vais', ['au', 'marché']);
    await input('Texte changé ', 0);
    assert.equal(await preview(), '');
    console.log(JSON.stringify({ clic: words, survolRepetition: hoverWords, clicMaintenu: clickWords }));
  } else if (mode === 'scan-zones') {
    const zones = ['menu', 'message', 'words', 'phrases', 'accept', 'keyboard', 'editing'];
    const choose = name => page(`get('scan-zones').querySelector('[data-value="${name}"]').click()`);
    const switchPress = `document.dispatchEvent(new KeyboardEvent('keydown', {key: ' ', code: 'Space', bubbles: true}))`;
    const escape = `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`;
    await isolateDesktopPointer();
    await page('flashEnabled = false; phraseSuggestionLimit = 4; get("scan-speed").value = "3000";');
    assert(await page('get("scan-zones").hidden'));
    await input('Je vais mang');
    await completedSuggestions();
    await page('remember("", 0, 0); updateMessage(); get("scan-toggle").click();');
    await page('get("scan-intro").querySelector("[value=start]").click()');
    await until(() => page('!get("scan-zones").hidden'));
    assert.deepEqual(await page(`scanItems().map(button => button.dataset.value)`), zones.filter(zone => !['phrases', 'accept'].includes(zone)));
    assert(await page(`(() => {
      const area = get('scan-zones').getBoundingClientRect();
      const last = get('scan-zones').lastElementChild.getBoundingClientRect();
      const menu = get('top-menu');
      return !menu.hidden && menu.contains(get('scan-toggle')) && menu.contains(get('repeat-toggle')) &&
        Math.abs(last.right - area.right) < 8;
    })()`));
    await page(`advanceScan(true); ${switchPress}`);
    assert.equal(await page('scanZone'), 'menu');
    assert.deepEqual(await page(`scanItems().slice(0, -1).map(button => button.id)`),
      ['open-quick-messages', 'toggle-theme', 'open-zoom', 'toggle-full-screen', 'pause-dwell', 'open-settings', 'open-about', 'open-documentation',
        'repeat-toggle', 'scan-toggle']);
    await choose('message');
    assert.deepEqual(await page(`scanItems().slice(0, -1).map(button => button.id)`), ['speak', 'copy-message', 'undo', 'clear']);
    await choose('words');
    assert(await page(`scanItems().slice(0, -1).some(button => button.dataset.action === 'complete')`));
    await choose('keyboard');
    assert(await page(`scanItems().slice(0, -1).every(button => get('tiles').contains(button) || get('board-navigation').contains(button))`));
    await choose('editing');
    assert(await page(`scanItems().slice(0, -1).includes(get('erase-word'))`));
    await page(`get('scan-toggle').click(); get('fixed-phrase-suggestions').click(); get('scan-toggle').click();`);
    assert.deepEqual(await page(`scanItems().map(button => button.dataset.value)`), zones);
    await choose('phrases');
    await until(() => page(`get('phrase-suggestion-options').querySelector('[data-count="2"]') !== null`), 65_000);
    const rowIndex = await page(`Array.from(get('phrase-suggestion-options').children)
      .findIndex(row => row.querySelector('[data-count="2"]'))`);
    assert(rowIndex >= 0);
    await showPhraseOption(rowIndex);
    const selection = await page(`(() => {
      const row = get('phrase-suggestion-options').children[${rowIndex}];
      const button = row.querySelector('button');
      const index = scanItems().indexOf(button);
      advanceScan(true);
      for (let step = 0; step < index; step++) advanceScan();
      const result = { phrase: row.getAttribute('aria-label'), prefix: 'Je vais ' + button.textContent + ' ' };
      ${switchPress};
      return result;
    })()`);
    assert.equal(await page('get("message").value'), selection.prefix);
    assert.equal(await page('scanZone'), 'phrases');
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    assert.equal(await page('activePhraseRequest.value'), selection.prefix);
    await choose('accept');
    assert.equal(await page('get("fixed-phrase-panel").hidden'), false);
    assert.deepEqual(await page('scanItems().slice(0, -1).map(button => button.id)'), ['accept-phrase']);
    await page(`advanceScan(true); ${switchPress}`);
    assert.equal(await page('get("message").value'), selection.phrase + ' ');
    await page(escape);
    assert.equal(await page('scanZone'), null);
    assert.equal(await page('get("scan-zones").hidden'), false);
    await page(escape);
    assert.equal(await page('get("scan-zones").hidden'), true);
    console.log(JSON.stringify({ zones, phraseAcceptee: selection.phrase }));
  } else if (mode === 'top-menu') {
    await isolateDesktopPointer();
    await page('fixedMenu = false; applyZoom(); renderGeneralSettings();');
    const edge = await page('({ x: Math.floor(innerWidth / 2), y: 79 })');
    const away = { x: edge.x, y: 80 };
    const hidden = () => page('get("top-menu").hidden');
    const boxes = () => page(`['layout', 'message', 'suggestion-line', 'board', 'keys']
      .map(id => get(id).getBoundingClientRect().toJSON())`);
    const initial = await boxes();
    assert.equal(await hidden(), true);
    await dispatchPointer('pointermove', edge);
    await sleep(850);
    assert.equal(await hidden(), true);
    await dispatchPointer('pointermove', away);
    await sleep(2150);
    assert.equal(await hidden(), true);

    await dispatchPointer('pointermove', edge);
    await sleep(1550);
    assert.equal(await hidden(), true);
    await until(async () => !(await hidden()), 2000);
    assert.deepEqual(await boxes(), initial);
    assert.equal(await page(`document.elementFromPoint(${edge.x}, 3)?.closest('header')?.id`), 'top-menu');
    assert(await page(`get('top-menu').getBoundingClientRect().bottom > get('message').getBoundingClientRect().top`));
    await sleep(2150);
    assert.equal(await hidden(), false);
    const menuBottom = await page(`get('top-menu').getBoundingClientRect().bottom`);
    assert(menuBottom > 80);
    await dispatchPointer('pointermove', { x: 2, y: (80 + menuBottom) / 2 });
    await sleep(2150);
    assert.equal(await hidden(), false);
    const outside = {x: 2, y: menuBottom + 8};
    await dispatchPointer('pointermove', outside);
    await sleep(850);
    assert.equal(await hidden(), false);
    await until(hidden, 2000);
    assert.deepEqual(await boxes(), initial);

    await page(`dwellEnabled = true; dwellPaused = false; dwellDelay = 2400; renderAccessSettings(); showTopMenu();`);
    const repeat = await page(`(() => {
      const {x, y, width, height} = get('repeat-toggle').getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    })()`);
    const previous = await page('repeatMode');
    await dispatchPointer('pointermove', repeat);
    await until(async () => (await page('repeatMode')) !== previous, 4200);
    await dispatchPointer('pointermove', outside);
    await until(hidden, 3600);
    assert.deepEqual(await boxes(), initial);
    console.log('Menu maintenu sous le pointeur et masqué deux secondes après sa sortie.');
  } else if (mode === 'full-screen') {
    await page('applyZoom()');
    await until(() => page('get("compute-status").dataset.active === "cpu" && get("about-version").textContent !== "—"'));
    const draft = 'Ce texte reste en place.';
    await input(draft, 7);
    const before = await page('({width: innerWidth, height: innerHeight})');
    const toggle = () => page(`showTopMenu(); get('toggle-full-screen').click();`);
    assert.equal(await page(`get('toggle-full-screen').getAttribute('aria-pressed')`), 'false');
    await toggle();
    await until(() => page(`get('toggle-full-screen').getAttribute('aria-pressed') === 'true' &&
      Math.abs(innerWidth - screen.width) <= 1 && Math.abs(innerHeight - screen.height) <= 1`));
    assert(await page(`innerHeight > ${before.height}`));
    assert.equal(await page(`get('toggle-full-screen').getAttribute('aria-label')`), 'Quitter le plein écran');
    await toggle();
    await until(() => page(`get('toggle-full-screen').getAttribute('aria-pressed') === 'false' &&
      innerWidth === ${before.width} && innerHeight === ${before.height}`));
    assert.equal(await page(`get('toggle-full-screen').getAttribute('aria-label')`), 'Plein écran');
    assert.deepEqual(await page('[message.value, message.selectionStart, message.selectionEnd]'), [draft, 7, 7]);
    console.log('Plein écran et restauration de la fenêtre vérifiés.');
  } else if (mode === 'layout-theme') {
    const geometry = await page(`(() => {
      const left = element => element.getBoundingClientRect().left;
      return {
        messageActionsLeft: left(document.querySelector('.composer-actions')) < left(get('message')),
        phraseStripHidden: get('sequence-track').getClientRects().length === 0 && get('fixed-phrase-panel').hidden,
        scanInMenu: get('scan-toggle').parentElement === get('main-menu') && get('repeat-toggle').parentElement === get('main-menu'),
        themeBeforeZoom: get('toggle-theme').nextElementSibling === get('open-zoom'),
      };
    })()`);
    assert(Object.values(geometry).every(Boolean), JSON.stringify(geometry));
    assert.equal(await page(`[...get('main-menu').querySelectorAll('button'),
      ...document.querySelectorAll('.composer-actions button')]
      .every(button => button.querySelector('svg[aria-hidden="true"] use') && button.title && button.getAttribute('aria-label'))`), true);
    const keyColors = () => page(`['clear', 'erase-word', 'shift-key'].map(id => getComputedStyle(get(id)).backgroundColor)
      .concat(getComputedStyle(get('keys').querySelector('[data-action=backspace]')).backgroundColor)`);
    assert.deepEqual(await keyColors(), ['rgb(165, 39, 60)', 'rgb(165, 39, 60)', 'rgb(255, 226, 138)', 'rgb(165, 39, 60)']);
    const actionSizes = await page(`(() => {
      const layout = get('layout');
      const sizes = () => Array.from(document.querySelectorAll('.composer-actions button'), button => {
        const {width, height} = button.getBoundingClientRect();
        return [width, height];
      });
      layout.style.width = '75rem';
      const desktop = sizes();
      layout.style.width = '24rem';
      const narrow = sizes();
      const textareaWidth = get('message').getBoundingClientRect().width;
      layout.style.removeProperty('width');
      return {desktop, narrow, textareaWidth};
    })()`);
    for (const sizes of [actionSizes.desktop, actionSizes.narrow]) {
      assert.equal(sizes.length, 4);
      assert(sizes.every(([width, height]) => Math.abs(width - sizes[0][0]) < 1 && Math.abs(height - sizes[0][1]) < 1));
    }
    assert(Math.abs(actionSizes.desktop[0][0] - 344) < 1 && actionSizes.textareaWidth > 100, JSON.stringify(actionSizes));
    assert.equal(await page('get("toggle-theme").getAttribute("aria-pressed")'), 'false');
    await input('Ce texte reste en place.');
    const light = await page(`['message', 'tiles', 'sequence-track'].map(id =>
      getComputedStyle(id === 'tiles' ? get(id).firstElementChild : get(id)).backgroundColor)`);
    await page('get("toggle-theme").click()');
    assert.equal(await page('document.documentElement.dataset.theme'), 'dark');
    assert.deepEqual(await keyColors(), ['rgb(165, 39, 60)', 'rgb(165, 39, 60)', 'rgb(255, 226, 138)', 'rgb(165, 39, 60)']);
    assert.equal(await page('get("toggle-theme").getAttribute("aria-pressed")'), 'true');
    const dark = await page(`['message', 'tiles', 'sequence-track'].map(id =>
      getComputedStyle(id === 'tiles' ? get(id).firstElementChild : get(id)).backgroundColor)`);
    assert(dark.every((color, index) => color !== light[index]));
    assert.equal(await page('get("message").value'), 'Ce texte reste en place.');
    await page('get("open-settings").click()');
    assert.equal(await page('getComputedStyle(get("settings")).backgroundColor'), 'rgb(32, 32, 52)');
    await page('get("settings").close()');
    assert.equal(await page('readSavedObject(readCookies().get(settingsCookieName), true).darkMode'), true);
    await page('location.reload()');
    await until(() => page(`document.documentElement?.dataset.theme === 'dark' &&
      document.getElementById('toggle-theme')?.getAttribute('aria-pressed') === 'true'`));
    await page('get("toggle-theme").click()');
    assert.equal(await page('document.documentElement.dataset.theme'), 'light');
    assert.equal(await page('readSavedObject(readCookies().get(settingsCookieName), true).darkMode'), false);
    console.log(JSON.stringify({ miseEnPage: geometry, modeSombreConserve: true }));
  } else if (mode === 'vowel-colors') {
    await isolateDesktopPointer();
    await page(`loadSettings({ ...currentSettings(), keyboardLayout: 'azerty-direct', keyboardGuideMode: 'off',
      flashEnabled: false, dwellEnabled: false, fixedPhrasesEnabled: false });
      applyZoom(); renderAccessSettings(); renderPhraseSettings(); renderBoard();`);
    const tile = char => `Array.from(tiles.querySelectorAll('button[data-character]')).find(button => button.dataset.character === ${JSON.stringify(char)})`;
    const isVowel = char => page(`Boolean(${tile(char)}?.classList.contains('vowel'))`);
    const color = char => page(`getComputedStyle(${tile(char)}).backgroundColor`);
    const keyLayout = (layout, group = null) => page(`keyboardLayout = ${JSON.stringify(layout)}; menuPage = 0; setGroup(${group});`);
    for (const [layout, group, vowel, consonant] of [
      ['azerty-direct', null, 'e', 'r'], ['qwerty-direct', null, 'e', 'r'],
      ['azerty', 0, 'a', 'z'], ['alphabetical', 0, 'a', 'b'],
    ]) {
      await keyLayout(layout, group);
      assert.equal(await isVowel(vowel), true, layout);
      assert.equal(await isVowel(consonant), false, layout);
      assert.notEqual(await color(vowel), await color(consonant), layout);
    }
    await keyLayout('azerty', 3);
    assert.equal(await isVowel('é'), true);
    await page("setShiftMode('once')");
    assert.equal(await page(`${tile('é')}.dataset.value`), '2');
    assert.equal(await isVowel('é'), false);
    await page("setShiftMode('off')");
    assert.equal(await isVowel('é'), true);

    await keyLayout('azerty-direct', 0);
    const accents = await page(`availableBoardPages.flatMap(index => {
      keyPage = index;
      renderBoard();
      return [...tiles.querySelectorAll('button[data-character]')].filter(button => button.classList.contains('vowel'))
        .map(button => button.dataset.character);
    }).join('')`);
    assert.equal(accents, 'éèêëàâäîïôöùûüœæÿ');
    await keyLayout('azerty-direct');
    await input('bonjo');
    await page("keyboardGuideMode = 'gray'; renderBoard();");
    assert.equal(await page(`getComputedStyle(${tile('e')}).filter`), 'grayscale(1)');
    for (const layout of ['expand', 'two-lines']) {
      await page(`keyboardGuideMode = ${JSON.stringify(layout)}; renderBoard();`);
      assert.equal(await isVowel('u'), true, layout);
    }

    await input('');
    await page(`keyboardGuideMode = 'off'; renderBoard(); get('open-settings').click();
      get('settings-tab-access').click(); get('grid-settings-toggle').click();`);
    assert.equal(await page("get('grid-settings').hidden"), false);
    const lightColors = new Set();
    const darkColors = new Set();
    for (const hue of ['blue', 'turquoise', 'purple', 'orange', 'pink']) {
      await page(`get('vowel-color-options').querySelector('[data-vowel-color=${hue}]').click();`);
      assert.equal(await page('currentSettings().vowelColor'), hue);
      await page('darkMode = false; renderTheme();');
      lightColors.add(await color('e'));
      await page('darkMode = true; renderTheme();');
      darkColors.add(await color('e'));
      await page(`${tile('e')}.classList.add('is-scanned')`);
      assert.equal(await color('e'), 'rgb(255, 220, 101)');
      await page(`${tile('e')}.classList.remove('is-scanned')`);
    }
    assert.equal(lightColors.size, 5);
    assert.equal(darkColors.size, 5);
    await page('location.reload()');
    await until(() => page("document.getElementById('board')?.dataset.vowelColor === 'pink'"));
    assert.equal(await page("get('vowel-color-options').querySelector('[data-vowel-color=pink]').getAttribute('aria-pressed')"), 'true');
    console.log('Couleurs des voyelles, Maj, thèmes, balayage et sauvegarde vérifiés.');
  } else if (mode === 'guide-lines') {
    await isolateDesktopPointer();
    await page(`loadSettings({ ...currentSettings(), keyboardLayout: 'azerty-direct', keyboardGuideMode: 'off',
      flashEnabled: false, dwellEnabled: false, fixedPhrasesEnabled: false });
      applyZoom(); renderAccessSettings(); renderPhraseSettings(); renderBoard();`);
    const cycle = expected => page(`keyboardGuide.click(); keyboardGuide.dataset.mode`).then(actual => assert.equal(actual, expected));
    const displayedColumns = () => page("Number(board.style.getPropertyValue('--board-columns'))");
    const hasTwoLines = () => page("board.classList.contains('uniform-rows')");
    const expandedLetters = () => page(`(() => {
      const current = menuPage;
      const letters = availableBoardPages.flatMap(index => {
        menuPage = index;
        renderBoard();
        return [...tiles.querySelectorAll('button[data-character]')].filter(isLetterButton).map(button => button.dataset.character);
      });
      menuPage = current;
      renderBoard();
      return letters.join('');
    })()`);
    const tilesGeometry = () => page(`[...tiles.querySelectorAll('button[data-character]')].map(button => {
      const {x, y, width, height} = button.getBoundingClientRect();
      return {character: button.dataset.character, disabled: button.disabled, x, y, width, height};
    })`);
    const editGeometry = () => page(`[...keys.querySelectorAll('button')].map(button => {
      const {x, y, width, height} = button.getBoundingClientRect(); return [x, y, width, height];
    })`);
    const assertUniform = (buttons, characters) => {
      assert.equal(buttons.map(button => button.character).join(''), characters);
      const rows = new Set(buttons.map(button => button.y));
      assert.equal(rows.size, 2);
      assert(buttons.every(button => !button.disabled && button.width > 0 &&
        Math.abs(button.width - buttons[0].width) < 0.1 && Math.abs(button.height - buttons[0].height) < 0.1));
      assert.equal(buttons.filter(button => button.y === buttons[0].y).length, Math.ceil(buttons.length / 2));
    };
    const normalEdits = await editGeometry();
    const normalLetters = (await tilesGeometry()).map(key => key.character);
    const assertEditsFixed = async () => {
      const current = await editGeometry();
      assert(current.every((key, index) => key.every((value, dimension) => Math.abs(value - normalEdits[index][dimension]) < 0.2)));
    };
    assert.equal(await page("get('two-line-columns-value').value"), '8');
    await page(`loadSettings({ ...currentSettings(), keyboardGuideMode: 'one-line' });`);
    assert.equal(await page('currentSettings().keyboardGuideMode'), 'two-lines');
    await page(`loadSettings({ ...currentSettings(), keyboardGuideMode: 'off' }); renderAccessSettings(); renderBoard();`);
    await cycle('gray');
    await cycle('expand');
    assert.equal(await expandedLetters(), 'abcdefghijklmnopqrstuvwxyz');
    await page("personalWords = ['zxzamot', 'zxzbmot', 'zxzcmot'];");
    await input('zxz');
    assert.equal(await expandedLetters(), 'abc');
    await input('');
    await cycle('two-lines');
    assert.equal(await hasTwoLines(), false);
    assert.deepEqual((await tilesGeometry()).map(key => key.character), normalLetters);
    await assertEditsFixed();

    await input('bonjo');
    assert.equal(await hasTwoLines(), true);
    const few = await tilesGeometry();
    assertUniform(few, "u.,'?");
    assert.equal(await displayedColumns(), 8);
    await assertEditsFixed();
    assert.equal(await page('boardPrevious.hidden && boardNext.hidden'), true);
    await page(`Array.from(tiles.querySelectorAll('button[data-character]')).find(button => button.dataset.character === "'").click()`);
    assert.equal(await page('message.value'), "bonjo'");
    await input('');
    assert.equal(await hasTwoLines(), false);

    await input('zxz');
    const more = await tilesGeometry();
    assertUniform(more, "abc.,'?");
    assert.equal(await displayedColumns(), 8);
    assert(Math.abs(few[0].width - more[0].width) < 0.1);
    await page("for (let i = 0; i < 4; i++) get('two-line-columns-less').click()");
    assert.equal(await displayedColumns(), 4);
    assertUniform(await tilesGeometry(), "abc.,'?");
    await page("get('two-line-columns-less').click()");
    assert.equal(await hasTwoLines(), false);
    assert.equal(await page('keyboardGuide.dataset.mode'), 'two-lines');
    assert((await tilesGeometry()).every(button => !button.disabled));
    await input('bonjo');
    assert.equal(await displayedColumns(), 3);
    assertUniform(await tilesGeometry(), "u.,'?");
    await cycle('off');

    await command('Emulation.setDeviceMetricsOverride', { width: 500, height: 540, deviceScaleFactor: 1, mobile: false });
    await page(`keyboardLayout = 'qwerty-direct'; menuPage = 0; renderBoard();
      for (let i = 0; i < 12; i++) get('two-line-columns-more').click();`);
    await input('');
    await cycle('gray');
    await cycle('expand');
    await cycle('two-lines');
    assert.equal(await displayedColumns(), 15);
    await page('renderBoard(false, true)');
    assertUniform(await tilesGeometry(), "abcdefghijklmnopqrstuvwxyz.,'?");
    assert.equal(await page('boardPrevious.hidden && boardNext.hidden'), true);

    await page('setGroup(0)');
    const accents = [...'éèêëàâäîïôöùûüçœæÿ'].sort((first, second) => first.localeCompare(second, 'fr')).join('');
    assertUniform(await tilesGeometry(), accents + ".,'?");
    await page("keyboardLayout = 'azerty'; setGroup(0);");
    assertUniform(await tilesGeometry(), "aeioprtuyz.,'?");
    assert.equal(await page('boardBack.hidden'), false);
    await page('setGroup(3)');
    assert.equal(await hasTwoLines(), false);
    await page('location.reload()');
    await until(() => page("document.getElementById('keyboard-guide')?.dataset.mode === 'two-lines'"));
    assert.equal(await page('currentSettings().twoLineColumns'), 15);
    console.log('Ordre alphabétique, largeur fixe et bascule automatique vérifiés.');
  } else if (mode === 'dwell-entry') {
    await isolateDesktopPointer();
    await page(`(() => {
      const { dwellEntryDelay: omitted, ...olderSettings } = currentSettings();
      loadSettings({ ...olderSettings, beepEnabled: false, flashEnabled: false, fixedMenu: true,
        dwellEnabled: true, repeatMode: 'off', dwellDelay: 500, dwellResumeDelay: 200 });
      applyZoom();
      renderAccessSettings();
    })()`);
    assert.equal(await page('currentSettings().dwellEntryDelay'), 500);
    assert.equal(await page("get('dwell-entry-seconds').value"), '0,5 s');
    await input('A');
    const key = "get('keys').querySelector('[data-action=space]')";
    const center = await page(`(() => {
      const {x, y, width, height} = ${key}.getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    })()`);
    const move = point => dispatchPointer('pointermove', point);
    const away = { x: 2, y: 120 };
    const ring = () => page(`${key}.classList.contains('is-dwelling')`);
    const text = () => page('message.value');

    await move(center);
    await sleep(160);
    assert.equal(await ring(), false);
    await move(away);
    await sleep(550);
    assert.equal(await text(), 'A');
    assert.equal(await page('pausedDwells.size'), 0);

    await move(center);
    await until(ring, 1250);
    assert.equal(await text(), 'A');
    await page(`dwellProgress.currentTime = 320; ${key}.dispatchEvent(new PointerEvent('pointerout', {
      bubbles: true, pointerId: 1, pointerType: 'mouse', relatedTarget: document.body
    }));`);
    assert.equal(await page(`${key}.hasAttribute('data-dwell-paused')`), true);
    await move(center);
    await sleep(280);
    assert.equal(await ring(), false);
    assert.equal(await page(`${key}.hasAttribute('data-dwell-paused')`), true);
    await until(() => page(`message.value === 'A '`), 1250);
    assert.equal(await ring(), false);

    await move(away);
    await move(center);
    await dispatchPointer('pointerdown', center, 1);
    await page(`${key}.click()`);
    assert.equal(await text(), 'A  ');
    await sleep(600);
    assert.equal(await text(), 'A  ');

    await page("for (let i = 0; i < 5; i++) get('dwell-entry-less').click()");
    assert.equal(await page("get('dwell-entry-less').disabled"), true);
    await move(away);
    await move(center);
    assert.equal(await ring(), true);
    await move(away);
    await page("get('dwell-entry-more').click(); get('dwell-entry-more').click();");
    assert.equal(await page("get('dwell-entry-seconds').value"), '0,2 s');
    await page('location.reload()');
    await until(() => page("document.getElementById('dwell-entry-seconds')?.value === '0,2 s'"));
    assert.equal(await page('currentSettings().dwellEntryDelay'), 200);
    console.log('Prise en compte du survol vérifiée avec abandon, reprise, clic et conservation du réglage.');
  } else if (mode === 'dwell-resume') {
    await isolateDesktopPointer();
    await page(`flashEnabled = false; dwellEnabled = true; dwellDelay = 1200;
      repeatMode = 'off'; applyZoom(); renderAccessSettings();`);
    const key = "get('keys').querySelector('[data-action=space]')";
    const position = selector => page(`(() => {
      const {x, y, width, height} = ${selector}.getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    })()`);
    const space = await position(key);
    const backspace = await position("get('keys').querySelector('[data-action=backspace]')");
    const away = { x: 2, y: 120 };
    const move = point => dispatchPointer('pointermove', point);
    const timer = () => page(`(() => {
      const button = ${key};
      const animation = button.getAnimations({subtree: true})[0];
      const ring = getComputedStyle(button, '::after');
      return { elapsed: animation?.currentTime ?? 0, running: button.classList.contains('is-dwelling'),
        paused: button.hasAttribute('data-dwell-paused'), duration: animation?.effect.getTiming().duration ?? 0,
        visible: ring.content !== 'none' && ring.visibility === 'visible' };
    })()`);
    assert.equal(await page("currentSettings().dwellResumeDelay"), 500);
    assert.equal(await page("get('dwell-resume-seconds').value"), '0,5 s');
    assert.equal(await page("currentSettings().dwellResumeThreshold"), 50);
    assert.equal(await page("get('dwell-resume-threshold-value').value"), '50 %');
    await page('dwellResumeDelay = 900');
    await input('A');
    await move(space);
    await until(async () => (await timer()).elapsed > 180, 850);
    await page(`dwellProgress.currentTime = 700; ${key}.dispatchEvent(new PointerEvent('pointerout', {
      bubbles: true, pointerId: 1, pointerType: 'mouse',
      relatedTarget: document.elementFromPoint(${backspace.x}, ${backspace.y})
    }))`);
    await move(backspace);
    const paused = await timer();
    assert(paused.paused && !paused.running && paused.visible && paused.elapsed > 650);
    await sleep(145);
    assert.equal((await timer()).elapsed, paused.elapsed);
    assert.equal(await page('message.value'), 'A');
    await move(space);
    const resumed = await timer();
    assert(resumed.running && !resumed.paused && resumed.elapsed >= paused.elapsed - 0.1 && resumed.duration === 1200,
      JSON.stringify({ paused, resumed }));
    await until(() => page("message.value === 'A '"), 900);
    assert.equal((await timer()).duration, 0);

    await page('dwellResumeDelay = 500');
    await move(away);
    await move(space);
    await page('dwellProgress.currentTime = 500; pauseDwell(1);');
    await move(away);
    const earlyPause = await timer();
    assert(!earlyPause.paused && !earlyPause.visible && earlyPause.elapsed === 0);
    await move(space);
    const earlyResume = await timer();
    assert(earlyResume.running && earlyResume.visible && earlyResume.elapsed < 150);
    await page('dwellProgress.currentTime = 600; pauseDwell(1);');
    const halfway = await timer();
    assert(halfway.paused && halfway.visible && Math.abs(halfway.elapsed - 600) < 0.1, JSON.stringify(halfway));
    await sleep(570);
    assert.equal((await timer()).duration, 0);
    await move(space);
    assert((await timer()).elapsed < 150);
    await move(away);

    await page("get('dwell-resume-threshold-less').click()");
    assert.equal(await page("get('dwell-resume-threshold-value').value"), '45 %');
    await move(space);
    await page('dwellProgress.currentTime = 550; pauseDwell(1);');
    assert((await timer()).paused);
    await move(away);
    await page("for (let i = 0; i < 10; i++) get('dwell-resume-threshold-less').click()");
    assert.equal(await page("get('dwell-resume-threshold-less').disabled"), true);
    await move(space);
    await page('dwellProgress.currentTime = 20; pauseDwell(1);');
    assert((await timer()).paused);
    await move(away);
    await page("for (let i = 0; i < 20; i++) get('dwell-resume-threshold-more').click()");
    assert.equal(await page("get('dwell-resume-threshold-more').disabled"), true);
    await move(space);
    await page('dwellProgress.currentTime = 1190; pauseDwell(1);');
    assert.equal((await timer()).paused, false);
    await move(away);
    await page("for (let i = 0; i < 7; i++) get('dwell-resume-threshold-less').click()");
    assert.equal(await page("get('dwell-resume-threshold-value').value"), '65 %');

    await page(`cancelDwell(); dwellResumeDelay = 100; renderAccessSettings(); get('dwell-resume-less').click();`);
    assert.equal(await page("currentSettings().dwellResumeDelay"), 0);
    assert.equal(await page("get('dwell-resume-less').disabled"), true);
    await move(space);
    await sleep(310);
    await move(away);
    assert.equal((await timer()).duration, 0);
    await move(space);
    assert((await timer()).elapsed < 150);
    await move(away);

    await page("get('dwell-resume-more').click(); get('dwell-resume-more').click();");
    assert.equal(await page("get('dwell-resume-seconds').value"), '0,2 s');
    await page('location.reload()');
    await until(() => page("document.getElementById('dwell-resume-seconds')?.value === '0,2 s'"));
    assert.equal(await page('currentSettings().dwellResumeDelay'), 200);
    assert.equal(await page('currentSettings().dwellResumeThreshold'), 65);
    console.log('Seuil et délai de reprise vérifiés, avec conservation du réglage.');
  } else if (mode === 'activation-timers') {
    await isolateDesktopPointer();
    await page(`flashEnabled = false; dwellEnabled = true; dwellDelay = 1000; dwellResumeDelay = 0; repeatMode = 'off';`);
    await input('A');
    const key = `get('keys').querySelector('[data-action=space]')`;
    const center = await page(`(() => {
      const {x, y, width, height} = ${key}.getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    })()`);
    const timer = () => page(`(() => {
      const button = ${key};
      const ring = getComputedStyle(button, '::after');
      const timing = button.getAnimations({ subtree: true })[0]?.effect.getTiming();
      return { angle: parseFloat(ring.getPropertyValue('--activation-progress')), content: ring.content,
        duration: timing?.duration ?? 0, easing: timing?.easing,
        circle: ring.backgroundImage.startsWith('conic-gradient') && ring.maskImage.startsWith('radial-gradient(circle closest-side'),
        segments: ring.maskImage.includes('repeating-conic-gradient') && ring.maskImage.includes('45deg') &&
          ring.maskComposite.split(',')[0].trim() === 'intersect',
        centered: [ring.top, ring.right, ring.bottom, ring.left].every(edge => edge === '0px'),
        translucent: ring.backgroundImage.includes(' / 0.72)') && ring.backgroundImage.includes(' / 0.22)'),
        pointerEvents: ring.pointerEvents };
    })()`);
    const away = { x: 2, y: 120 };
    await dispatchPointer('pointermove', center);
    await until(async () => {
      const current = await timer();
      return current.angle > 0 && current.angle < 360;
    }, 750);
    const active = await timer();
    assert.equal(active.duration, 1000);
    assert.equal(active.easing, await page("reducedMotion.matches ? 'steps(8)' : 'linear'"));
    assert.equal(active.circle, true);
    assert.equal(active.segments, true);
    assert.equal(active.centered, true);
    assert.equal(active.translucent, true);
    assert.equal(active.pointerEvents, 'none');
    await dispatchPointer('pointermove', away);
    assert.equal((await timer()).content, 'none');
    assert.equal((await timer()).duration, 0);
    assert.equal(await page('message.value'), 'A');

    await dispatchPointer('pointermove', center);
    await until(() => page(`message.value === 'A '`), 2500);
    assert.equal((await timer()).content, 'none');
    await page(`dwellEnabled = false; repeatMode = 'once'; repeatDelay = 500;`);
    await dispatchPointer('pointerdown', center, 1);
    assert.equal(await page('message.value'), 'A  ');
    assert.equal((await timer()).duration, 500);
    assert.equal((await timer()).circle, true);
    await until(() => page(`message.value === 'A   '`), 2000);
    await dispatchPointer('pointerup', center);
    assert.equal((await timer()).content, 'none');
    assert.equal((await timer()).duration, 0);
    console.log('Anneau vérifié pendant le survol et la répétition, puis retiré après annulation ou activation.');
  } else if (mode === 'repeat-modes') {
    await isolateDesktopPointer();
    const away = { x: 2, y: 120 };
    const size = () => page('message.value.length');
    const center = () => page(`(() => {
      const {x, y, width, height} = get('keys').querySelector('[data-action=backspace]').getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    })()`);
    await page(`(() => {
      const settings = currentSettings();
      delete settings.repeatMode;
      loadSettings({...settings, repeatEnabled: true});
      renderAccessSettings();
    })()`);
    assert.equal(await page('repeatMode'), 'continuous');
    await page(`get('repeat-toggle').click(); flashEnabled = false; dwellDelay = 500; repeatDelay = 500; repeatInterval = 100;`);

    for (const [mode, label] of [['off', 'Répétition inactive'], ['once', 'Une répétition'], ['continuous', 'Répétition infinie']]) {
      assert.deepEqual(await page(`[get('repeat-toggle').dataset.mode, get('repeat-toggle').getAttribute('aria-label')]`), [mode, label]);
      for (const source of ['hover', 'press']) {
        await page(`dwellEnabled = ${source === 'hover'}`);
        await input('abcdefghij');
        await dispatchPointer('pointermove', away);
        const key = await center();
        await dispatchPointer('pointermove', key);
        if (source === 'press') await dispatchPointer('pointerdown', key, 1);
        const offCount = source === 'hover' ? 9 : 10;
        const matches = count => mode === 'off' ? count === offCount : mode === 'once' ? count === 8 : count < 8;
        await until(async () => matches(await size()), 5000);
        if (mode !== 'continuous') {
          await sleep(650);
          assert.equal(await size(), mode === 'off' ? offCount : 8);
        }
        if (source === 'press') {
          await dispatchPointer('pointerup', key);
          await page(`get('keys').querySelector('[data-action=backspace]').dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 1}))`);
          if (mode === 'off') assert.equal(await size(), 9);
          if (mode === 'once') assert.equal(await size(), 8);
        }
        await dispatchPointer('pointermove', away);
        const stopped = await size();
        await sleep(250);
        assert.equal(await size(), stopped);
      }
      await page(`get('repeat-toggle').click()`);
    }
    assert.equal(await page('repeatMode'), 'off');
    await page(`get('repeat-toggle').click(); location.reload();`);
    await until(() => page(`document.getElementById('repeat-toggle')?.dataset.mode === 'once'`));
    console.log('Trois modes de répétition vérifiés au survol et au clic maintenu, avec reprise du profil.');
  } else if (mode === 'erase-word') {
    const erase = () => page('get("erase-word").click()');
    const message = () => page('get("message").value');
    await isolateDesktopPointer();
    assert(await page('get("erase-word").disabled'));
    await input('Je choisis aujourd’hui  ');
    assert(await page('scanItems("editing").includes(get("erase-word"))'));
    await erase();
    assert.equal(await message(), 'Je choisis ');
    await page('get("undo").click()');
    assert.equal(await message(), 'Je choisis aujourd’hui  ');
    await input('avant porte-monnaie après', 'avant porte-'.length);
    await erase();
    assert.equal(await message(), 'avant après');
    await input('bonjour à tous', 3);
    await erase();
    assert.equal(await message(), 'à tous');
    await input('un deux trois');
    await page(`get('message').setSelectionRange(3, 8)`);
    await erase();
    assert.equal(await message(), 'un trois');
    await input('seul');
    await erase();
    assert.equal(await message(), '');
    assert(await page('get("erase-word").disabled'));

    const point = () => page(`(async () => {
      const key = get('erase-word');
      key.scrollIntoView({block: 'center'});
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const {x, y, width, height} = key.getBoundingClientRect();
      return {x: x + width / 2, y: y + height / 2};
    })()`);
    await page('flashEnabled = false; dwellEnabled = true; dwellDelay = 500; repeatMode = "off";');
    await input('un deux');
    await dispatchPointer('pointermove', await point());
    await until(async () => (await message()) === 'un ', 4000);
    await dispatchPointer('pointermove', {x: 2, y: 88});
    await page('dwellEnabled = false; repeatMode = "continuous"; repeatDelay = 500; repeatInterval = 300;');
    await input('un deux trois');
    const center = await point();
    await dispatchPointer('pointerdown', center, 1);
    try {
      assert.equal(await message(), 'un deux ');
      await until(async () => (await message()) === '', 4000);
    } finally {
      await dispatchPointer('pointerup', center);
    }
    assert(await page('get("erase-word").disabled'));
    console.log('Effacement au clic, au survol et en répétition vérifié, y compris au milieu d’un mot et après annulation.');
  } else if (mode === 'quick-page') {
    const click = selector => page(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const switchPress = `document.dispatchEvent(new KeyboardEvent('keydown', {key: ' ', code: 'Space', bubbles: true}))`;
    await isolateDesktopPointer();
    assert.equal(await page(`get('open-quick-messages').parentElement.id`), 'main-menu');
    assert.equal(await page(`get('board').querySelector('[data-action=phrases], [data-action=phrase-category], [data-action=phrase]')`), null);
    assert.equal(await page(`get('quick-page').hidden && !get('layout').hidden && get('hide-quick') === null`), true);
    await input('Avant après', 5);
    await click('#open-quick-messages');
    await until(() => page(`!get('quick-page').hidden && get('layout').hidden`));
    assert.equal(await page(`get('open-quick-messages').getAttribute('aria-label')`), 'Retour au clavier');
    assert.equal(await page(`document.activeElement.id`), 'quick-page-title');
    assert.deepEqual(await page(`Array.from(get('quick-replies').children, button => button.textContent)`), ['Oui.', 'Non.']);
    assert.equal(await page(`quickPhraseChoices.children.length`), 8);
    await click('#quick-phrase-choices [data-action=phrase-category][data-value="4"]');
    await until(() => page(`quickPhraseChoices.getAttribute('aria-label') === 'Boire et manger'`));
    assert(await page(`Boolean(quickPhraseChoices.querySelector('[data-value="Je voudrais de l’eau."]'))`));
    await click('#quick-phrase-choices [data-action=phrase-category]:not([data-value])');
    await until(() => page(`quickPhraseChoices.getAttribute('aria-label') === 'Catégories de phrases'`));
    await page('hideTopMenu()');
    await click('#quick-replies [data-value="Oui."]');
    await until(() => page(`get('quick-page').hidden && !get('layout').hidden`));
    assert.equal(await page(`message.value`), 'Avant Oui. après');
    assert.equal(await page(`document.activeElement.id`), 'message');
    await page(`history = ['Un message déjà lu.']; save(); renderHistory(); flashEnabled = false;`);
    await click('#open-quick-messages');
    await click('#show-history');
    await click('#history [data-action=restore]');
    assert.equal(await page(`message.value`), 'Un message déjà lu.');
    assert.equal(await page(`get('quick-page').hidden`), true);
    await click('#undo');
    assert.equal(await page(`message.value`), 'Avant Oui. après');

    await input('');
    await page(`get('scan-speed').value = '3000'`);
    await click('#scan-toggle');
    await click('#scan-intro [value=start]');
    await until(() => page(`!get('scan-zones').hidden`));
    await click('#scan-zones [data-value=menu]');
    assert.equal(await page('scanTarget.id'), 'open-quick-messages');
    await page(switchPress);
    assert.equal(await page(`scanZone`), 'phrases');
    assert.deepEqual(await page(`Array.from(scanZoneButtons).filter(button => !button.hidden).map(button => button.dataset.value)`), ['menu', 'phrases']);
    assert.equal(await page(`get('scan-zones').closest('header').id`), 'top-menu');
    await page(`(() => {
      const yes = get('quick-replies').firstElementChild;
      const index = scanItems().indexOf(yes);
      advanceScan(true);
      for (let step = 0; step < index; step++) advanceScan();
      ${switchPress};
    })()`);
    assert.equal(await page(`message.value`), 'Oui.');
    assert.equal(await page(`scanZone`), 'message');
    assert.equal(await page(`get('scan-toggle').closest('header').id`), 'top-menu');
    assert.equal(await page(`get('quick-page').hidden`), true);
    await click('#scan-toggle');
    await click('#open-quick-messages');
    assert.equal(await page(`get('layout').hidden && !get('quick-page').hidden`), true);
    await click('#open-quick-messages');
    assert.equal(await page(`!get('layout').hidden && get('quick-page').hidden && message.value === 'Oui.'`), true);
    console.log('Page des messages rapides, catégories, insertion, historique et balayage vérifiés.');
  } else if (mode === 'one-page') {
    const resize = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const click = id => page(`get(${JSON.stringify(id)}).click()`);
    const visibleLetters = () => page(`Array.from(get('tiles').querySelectorAll('[data-character]'), key => key.dataset.character).join('')`);
    await resize(1280, 660);
    await page(`(() => {
      loadSettings({...currentSettings(), flashEnabled: false, keyboardLayout: 'azerty-direct', tileHeight: 112,
        suggestionHeight: 80});
      renderAccessSettings();
      renderSuggestionSettings();
      renderBoard();
    })()`);
    await until(() => page(`!get('board-next').hidden && get('board-next').getBoundingClientRect().bottom <= innerHeight + 1`));
    const screen = await page(`({ scrolling: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      board: get('board').scrollHeight - get('board').clientHeight,
      editingBottom: get('keys').getBoundingClientRect().bottom, height: innerHeight })`);
    assert(screen.scrolling <= 1 && screen.board <= 2 && screen.editingBottom <= screen.height + 1, JSON.stringify(screen));
    let letters = await visibleLetters();
    for (let turn = 0; turn < 3 && await page('!get("board-next").disabled'); turn++) {
      await click('board-next');
      letters += await visibleLetters();
    }
    assert.equal(letters, 'azertyuiopqsdfghjklmwxcvbn.,’?');
    await click('board-previous');
    assert(await page('!get("board-next").disabled'));
    await resize(880, 456);
    await until(() => page('innerHeight < 640'));
    await page('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const compact = await page(`({height: innerHeight, tileHeight: getComputedStyle(get('board')).getPropertyValue('--board-tile-height'),
      bounds: Object.fromEntries(['layout','message','board','scan-toggle','tiles','direct-groups','board-navigation','keys'].map(id => {
        const {top, bottom} = get(id).getBoundingClientRect();
        return [id, {top, bottom}];
      }))})`);
    assert(compact.bounds.keys.bottom <= compact.height + 1, JSON.stringify(compact));
    assert(await page(`document.documentElement.scrollHeight <= document.documentElement.clientHeight + 1`));
    await resize(1500, 1200);
    await until(() => page(`get('board-next').hidden && get('tiles').querySelectorAll('[data-character]').length === 30`));
    await resize(1280, 660);
    await page(`(() => {
      fixedPhrasesEnabled = true;
      renderPhraseSettings();
      cancelPhraseRequest();
      renderPhraseRows(Array.from({length: 12}, (_, index) => {
        const words = ['Proposition', 'numéro', String(index + 1) + '.'];
        return { label: words.join(' '), words, fragment: '' };
      }));
    })()`);
    const visiblePhrases = () => page(`Array.from(get('phrase-suggestion-options').children).filter(row => !row.hidden)
      .map(row => row.getAttribute('aria-label'))`);
    await until(() => page(`!get('phrase-scroll-down').disabled`));
    let phrases = await visiblePhrases();
    for (let turn = 0; turn < 12 && await page('!get("phrase-scroll-down").disabled'); turn++) {
      await click('phrase-scroll-down');
      phrases = phrases.concat(await visiblePhrases());
    }
    assert.deepEqual(phrases, Array.from({length: 12}, (_, index) => 'Proposition numéro ' + (index + 1) + '.'));
    const phraseScreen = await page(`({pagerBottom: get('phrase-scroll-down').getBoundingClientRect().bottom,
      panelBottom: get('fixed-phrase-panel').getBoundingClientRect().bottom,
      height: innerHeight, scroll: document.documentElement.scrollHeight - document.documentElement.clientHeight})`);
    assert(phraseScreen.pagerBottom <= phraseScreen.height + 1 && phraseScreen.scroll <= 1, JSON.stringify(phraseScreen));
    await resize(450, 650);
    await until(() => page(`innerWidth < 590 && get('fixed-phrase-panel').getBoundingClientRect().top >= get('board').getBoundingClientRect().bottom - 1`));
    await page('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const narrow = await page(`({panelBottom: get('fixed-phrase-panel').getBoundingClientRect().bottom,
      pagerBottom: get('phrase-scroll-down').getBoundingClientRect().bottom,
      height: innerHeight, scroll: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      bounds: Object.fromEntries(['layout','board-area','board','keys','fixed-phrase-panel','fixed-phrase-title',
        'suggestion-sequence','phrase-suggestion-menu','phrase-suggestion-status','phrase-suggestion-options','phrase-suggestion-scroll'].map(id => {
        const element = get(id);
        const {top, bottom} = element.getBoundingClientRect();
        return [id, [Math.round(top), Math.round(bottom), element.clientHeight, element.scrollHeight]];
      }))})`);
    assert(narrow.pagerBottom <= narrow.panelBottom + 1 && narrow.panelBottom <= narrow.height + 1 && narrow.scroll <= 1, JSON.stringify(narrow));
    console.log(JSON.stringify({ hauteur: screen.height, lettresAccessibles: letters.length, phrasesAccessibles: phrases.length }));
  } else if (mode === 'direct-keyboards') {
    await command('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1200, deviceScaleFactor: 1, mobile: false });
    const click = selector => page(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const gridSize = (id, value) => page(`(() => {
      const slider = get(${JSON.stringify(id)});
      slider.valueAsNumber = ${value};
      slider.dispatchEvent(new Event('input'));
      slider.dispatchEvent(new Event('change'));
    })()`);
    const layout = name => page(`(() => {
      get('keyboard-layout').value = ${JSON.stringify(name)};
      get('keyboard-layout').dispatchEvent(new Event('change'));
    })()`);
    const letters = () => page(`[...get('tiles').querySelectorAll('button')].reduce((rows, button) => {
      const row = Number(button.style.gridRow) - 1;
      rows[row] = (rows[row] ?? '') + button.dataset.character;
      return rows;
    }, [])`);
    const submenu = () => page(`({
      columns: Number(get('board').style.getPropertyValue('--board-columns')),
      rows: Number(get('tiles').style.gridTemplateRows.split('(')[1]?.split(',')[0]),
      keys: Array.from(get('tiles').querySelectorAll('[data-character]'), button => button.dataset.character).join(''),
    })`);
    await page('flashEnabled = false; stayInSubmenu = false;');
    await click('#open-settings');
    await click('#grid-settings-toggle');
    const narrowSliderWidth = await page(`(() => {
      const settings = get('grid-settings');
      settings.style.width = '9.5rem';
      const width = get('menu-columns').getBoundingClientRect().width;
      settings.style.removeProperty('width');
      return width;
    })()`);
    assert(narrowSliderWidth > 24);
    await gridSize('menu-columns', 2);
    await gridSize('menu-rows', 1);
    await layout('azerty-direct');
    assert.equal(await page('get("grid-settings").querySelectorAll("button:disabled").length'), 0);
    await gridSize('keys-columns', 2);
    await gridSize('keys-rows', 2);
    await click('#settings button[type=submit]');
    assert.deepEqual(await letters(), ['azertyuiop', 'qsdfghjklm', 'wxcvbn.,’?']);
    assert.equal(await page('get("board-navigation").hidden'), true);
    assert.equal(await page(`scanItems('keyboard').filter(button => get('tiles').contains(button)).length`), 30);
    await click('#tiles [data-character=a]');
    await click('#tiles [data-character=z]');
    assert.equal(await page('get("message").value'), 'Az');
    await click('#direct-groups [data-value="0"]');
    assert.deepEqual(await submenu(), { columns: 2, rows: 2, keys: 'éèêë' });
    await click('#board-next');
    assert.deepEqual(await submenu(), { columns: 2, rows: 2, keys: 'àâäî' });
    await click('#tiles [data-character="à"]');
    assert.equal(await page('get("message").value'), 'Azà');
    assert.deepEqual(await letters(), ['azertyuiop', 'qsdfghjklm', 'wxcvbn.,’?']);
    await click('#open-settings');
    await layout('qwerty-direct');
    await gridSize('keys-columns', 3);
    await gridSize('keys-rows', 1);
    await click('#settings button[type=submit]');
    assert.deepEqual(await letters(), ['qwertyuiop', 'asdfghjkl', 'zxcvbnm.,’?']);
    await click('#direct-groups [data-value="1"]');
    assert.deepEqual(await submenu(), { columns: 3, rows: 1, keys: '123' });
    await click('#board-next');
    assert.deepEqual(await submenu(), { columns: 3, rows: 1, keys: '456' });
    await click('#tiles [data-character="4"]');
    assert.equal(await page('get("message").value'), 'Azà4');
    await click('#tiles [data-character=m]');
    assert.equal(await page('get("message").value'), 'Azà4m');
    await click('#direct-groups [data-value="1"]');
    for (let pageIndex = 0; pageIndex < 4; pageIndex++) await click('#board-next');
    assert.deepEqual(await submenu(), { columns: 3, rows: 1, keys: '?!:' });
    await click('#tiles [data-character="?"]');
    assert.equal(await page('get("message").value'), 'Azà4m?');
    await page('location.reload()');
    await until(() => page(`document.getElementById('keyboard-layout')?.value === 'qwerty-direct' &&
      document.getElementById('tiles').children.length === 30`));
    await layout('alphabetical');
    assert(await page(`[...get('grid-settings').querySelectorAll('fieldset')].every(field => !field.disabled)`));
    assert.deepEqual(await page('[gridLayout["menu-columns"], gridLayout["menu-rows"], gridLayout["keys-columns"], gridLayout["keys-rows"]]'), [2, 1, 3, 1]);
    const dimensions = ['menu-columns', 'menu-rows', 'keys-columns', 'keys-rows'];
    for (const id of dimensions) await gridSize(id, 12);
    assert.deepEqual(await page(`Array.from(gridFields.values(), ({slider, more}) => [slider.valueAsNumber, more.disabled])`),
      dimensions.map(() => [12, true]));
    assert.equal((await submenu()).columns, 12);
    await page('location.reload()');
    await until(() => page(`typeof gridFields !== 'undefined' && gridFields.size === 4 &&
      [...gridFields.values()].every(({slider}) => slider.valueAsNumber === 12)`));
    await gridSize('menu-columns', 0);
    assert.deepEqual(await page(`[get('menu-columns').getAttribute('aria-valuetext'), gridLayout['menu-columns']]`), ['Automatique', 0]);
    assert.equal(await page('get("menu-columns").closest(".dimension").querySelector("output").value'), 'Auto');
    await click('[data-dimension="menu-columns"][data-value="1"]');
    assert.equal(await page('get("menu-columns").valueAsNumber'), 1);
    console.log('Curseurs Auto à 12, sauvegarde et pagination AZERTY et QWERTY vérifiées.');
  } else if (restarting) {
    assert.equal(await page('document.querySelector("#flash-toggle").getAttribute("aria-checked")'), 'true');
    assert.equal(await page('get("quick-page").hidden'), true);
    assert.equal(await page('document.querySelector("#keyboard-layout").value'), 'azerty');
    assert.equal(await page('document.querySelector("#configuration-select option:checked").textContent'), 'Vérification');
    const saved = await page(`JSON.parse(localStorage.getItem('parole-libre.v1'))`);
    assert.equal(saved.suggestionMinimum, 1);
    assert.equal(saved.suggestionLimit, 3);
    assert.equal(saved.suggestionSort, 'frequency');
    assert.equal(saved.suggestionAutoSpace, false);
    assert.equal(saved.computeMode, 'gpu');
    assert.equal(saved.suggestionSize, 'large');
    assert.equal(await page('document.querySelector("#suggestion-line").dataset.size'), 'large');
    assert.deepEqual(saved.personalWords, ['baladou', 'Bazarus', 'bonsoir']);
    assert.deepEqual(saved.excludedWords, ['bonjour', 'bonsoir']);
    console.log('Relance : profil actif et réglages du clavier et des suggestions retrouvés.');
  } else {
    const about = await page(`(() => {
      const button = document.querySelector('#open-about');
      const dialog = document.querySelector('#about');
      const besideSettings = button.previousElementSibling.id === 'open-settings';
      button.focus();
      button.click();
      const result = {
        besideSettings,
        open: dialog.open,
        closeFocused: dialog.contains(document.activeElement),
        name: document.querySelector('#about-name').textContent.trim(),
        email: document.querySelector('#about-email').textContent.trim()
      };
      dialog.querySelector('button').click();
      result.closed = !dialog.open;
      result.focusRestored = document.activeElement === button;
      return result;
    })()`);
    assert(about.besideSettings && about.open && about.closeFocused && about.closed && about.focusRestored);
    assert.equal(about.name, 'Gaetano FICHERA');
    assert.equal(about.email, 'gaetanof@gmail.com');
    console.log('À propos : placement, coordonnées, fermeture et retour du focus vérifiés.');
    const initial = await page(`JSON.parse(localStorage.getItem('parole-libre.v1'))`);
    assert.equal(initial.dwellEnabled, true);
    assert.equal(initial.dwellDelay, 1000);
    assert.equal(initial.speed, '800');
    assert.equal(initial.beepEnabled, true);
    assert.equal(initial.flashEnabled, true);
    assert.equal(initial.suggestionAutoSpace, true);
    assert.equal(initial.tileHeight, 112);
    assert.deepEqual(initial.gridLayout, { 'menu-columns': 5, 'menu-rows': 3, 'keys-columns': 5, 'keys-rows': 3 });
    console.log('Réglages importés appliqués à un profil neuf.');
    assert.equal(await page('document.querySelector("#prediction-setting")'), null);
    await input('b');
    assert.deepEqual(await suggestions(), []);
    await input('Bon');
    assert.deepEqual(await completedSuggestions(), ['Bonne', 'Bonjour', 'Bonsoir', 'Bons', 'Bonheur',
      'Bonnes', 'Bonté', 'Bonbons', 'Bonhomme', 'Bonbon']);
    await input('J’écou');
    await completedSuggestions();
    await page('Array.from(document.querySelectorAll("#suggestions button")).find(b => b.textContent === "écoute").click()');
    assert.equal(await page('document.querySelector("textarea").value'), 'J’écoute ');
    assert.deepEqual(await suggestions(), []);
    console.log('Deux caractères minimum, dix formes classées, complétion après une apostrophe.');
    await input('Bon!', 3);
    await completedSuggestions();
    await page('document.querySelector("#suggestions [data-value=Bonjour]").click()');
    assert.equal(await page('message.value'), 'Bonjour!');
    await input('Bon matin', 3);
    await completedSuggestions();
    await page('document.querySelector("#suggestions [data-value=Bonjour]").click()');
    assert.equal(await page('message.value'), 'Bonjour matin');
    assert.equal(await page('message.selectionStart'), 'Bonjour '.length);

    await page(`(() => {
      document.querySelector('#open-settings').click();
      document.querySelector('#dwell-toggle').click();
      document.querySelector('#settings button[type=submit]').click();
    })()`);
    assert.equal(await page('document.querySelector("#settings").open'), false);
    await sleep(350);

    const group = '#tiles [data-action=group]';
    const letter = '#tiles [data-action=character]';
    const flashed = () => page('!document.querySelector("#activation-flash").hidden');
    const visible = selector => page(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    const press = selector => page(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const hoverAt = async selector => {
      await page(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block: 'center', behavior: 'instant'})`);
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 88 });
      await sleep(100);
      const center = await page(`(() => {
        const button = document.querySelector(${JSON.stringify(selector)});
        const box = button.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        if (document.elementFromPoint(x, y)?.closest('button') !== button) throw new Error('Touche de test hors du champ.');
        return { x, y };
      })()`);
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...center });
    };
    await press(group);
    assert.equal(await flashed(), true);
    assert.equal(await visible(group), true);
    await until(async () => !(await flashed()) && await visible(letter));
    await press(letter);
    assert.equal(await flashed(), true);
    assert.equal(await visible(letter), true);
    await until(async () => !(await flashed()) && await visible(group));

    await press('#scan-toggle');
    await press('#scan-intro button[value=start]');
    await until(() => visible('#scan-zones [data-value=menu].is-scanned'));
    await press('#scan-zones [data-value=keyboard]');
    await until(() => visible(group + '.is-scanned'));
    await page(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }))`);
    assert.equal(await flashed(), true);
    assert.equal(await visible(group + '.is-scanned'), true);
    await until(async () => !(await flashed()) && await visible(letter + '.is-scanned'));
    await press('#scan-toggle');
    await until(async () => !(await flashed()));
    await press('#tiles [data-action=back]');
    await until(async () => !(await flashed()) && await visible(group));
    console.log('Clic et balayage : le tableau change après la surbrillance.');

    const categoryNames = await page('phraseCategories.map(category => category.name)');
    assert.deepEqual(categoryNames, ['Aide urgente', 'Réponses et conversation', 'Confort et position', 'Douleur et soins',
      'Boire et manger', 'Toilettes et hygiène', 'Pièce et appareils', 'Proches et émotions']);
    const configuredPhrases = await page('[...quickReplies, ...phraseCategories.flatMap(category => category.phrases)]');
    assert.equal(configuredPhrases.length, 54);
    assert.equal(new Set(configuredPhrases).size, 54);
    for (const original of ['Oui.', 'Non.', 'J’ai besoin d’aide.', 'J’ai mal.', 'J’ai soif.',
      'Change-moi de position, s’il te plaît.', 'Attends un instant.', 'Merci.']) {
      assert(configuredPhrases.includes(original));
    }
    const urgency = '#quick-phrase-choices [data-action=phrase-category][data-value="0"]';
    const backToCategories = '#quick-phrase-choices [data-action=phrase-category]:not([data-value])';
    await press('#open-quick-messages');
    await until(async () => !(await flashed()) && await page('!get("quick-page").hidden'));
    assert.deepEqual(await page('Array.from(get("quick-replies").children, button => button.textContent)'), ['Oui.', 'Non.']);
    await press(urgency);
    await until(async () => !(await flashed()) && await visible(backToCategories));
    assert.equal(await page('quickPhraseChoices.getAttribute("aria-label")'), 'Aide urgente');
    await press(backToCategories);
    await until(async () => !(await flashed()) && await visible(urgency));
    await press(urgency);
    await until(async () => !(await flashed()) && await visible(backToCategories));
    await input('');
    await press('#quick-phrase-choices [data-action=phrase]');
    assert.equal(await page('message.value'), 'J’ai besoin d’aide tout de suite.');
    await until(async () => !(await flashed()) && await page('get("quick-page").hidden'));

    await input('');
    await page(`(() => {
      document.querySelector('#open-settings').click();
      document.querySelector('#dwell-toggle').click();
      document.querySelector('#dwell-less').click();
      document.querySelector('#dwell-less').click();
      document.querySelector('#settings button[type=submit]').click();
    })()`);
    await sleep(350);
    assert.equal(await page('document.querySelector("#settings").open'), false);
    assert.equal(await page('document.querySelector("#dwell-toggle").getAttribute("aria-checked")'), 'true');
    await hoverAt(group);
    await until(() => visible(group + '.is-dwelling'), 4000);
    await until(async () => (await flashed()) && await visible(group), 4000);
    await until(() => visible(letter + '.is-dwelling'), 4000);
    await until(() => page('document.querySelector("textarea").value.length === 1'), 4000);
    await until(async () => !(await flashed()) && await visible(group), 4000);
    console.log('Survol : la lettre sous le pointeur s’active après ouverture du sous-menu.');
    const listenSuggestion = '#suggestions [data-value="écoute"]';
    await input('J’écou');
    await completedSuggestions();
    await hoverAt(listenSuggestion);
    await until(() => page('message.value === "J’écoute "'), 4000);
    await until(async () => !(await flashed()));
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 88 });

    await page(`(() => {
      document.querySelector('#open-settings').click();
      document.querySelector('#dwell-toggle').click();
      const layout = document.querySelector('#keyboard-layout');
      layout.value = 'azerty';
      layout.dispatchEvent(new Event('change'));
      const accessTab = document.querySelector('#settings-tab-access');
      accessTab.focus();
      accessTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    })()`);
    assert.equal(await page('document.activeElement.id'), 'settings-tab-suggestions');
    assert.equal(await page('document.querySelector("#settings-panel-access").hidden'), true);
    assert.equal(await page('document.querySelector("#settings-panel-suggestions").hidden'), false);
    assert.equal(await page('document.querySelector("#suggestion-line").dataset.size'), 'medium');
    await press('#suggestion-auto-space');
    assert.equal(await page('document.querySelector("#suggestion-auto-space").getAttribute("aria-checked")'), 'false');
    await input('J’écou');
    await completedSuggestions();
    await press(listenSuggestion);
    assert.equal(await page('message.value'), 'J’écoute');
    console.log('Espace automatique vérifié au clic, au survol et avec la case décochée.');
    await page(`(() => {
      document.querySelector('#suggestion-minimum [data-letters="1"]').click();
      document.querySelector('#suggestion-sort [data-sort=frequency]').click();
      document.querySelector('#compute-mode [data-mode=gpu]').click();
      document.querySelector('#suggestion-size [data-size=small]').click();
      for (let i = 0; i < 7; i += 1) document.querySelector('#suggestion-limit-less').click();
      const personal = document.querySelector('#suggestion-personal');
      personal.value = 'baladou\\nBazarus\\nbonsoir\\nune phrase';
      personal.dispatchEvent(new Event('input'));
      const excluded = document.querySelector('#suggestion-excluded');
      excluded.value = 'bonjour\\nbonsoir';
      excluded.dispatchEvent(new Event('input'));
    })()`);
    assert.match(await page('document.querySelector("#suggestion-dictionary-status").textContent'), /ignorées/);
    await input('b');
    const personalSuggestions = await completedSuggestions();
    assert.equal(personalSuggestions.length, 3);
    assert.deepEqual(personalSuggestions.slice(0, 2), ['baladou', 'Bazarus']);
    await input('bon');
    const filtered = await completedSuggestions();
    assert.equal(filtered.length, 3);
    assert.equal(filtered.includes('bonjour') || filtered.includes('bonsoir'), false);
    await input('d');
    assert((await completedSuggestions()).every(word => word.startsWith('d') && word.length >= 4));
    const height = selector => page(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().height`);
    const small = await height('#suggestions button');
    await page('document.querySelector("#suggestion-size [data-size=medium]").click()');
    const medium = await height('#suggestions button');
    await page('document.querySelector("#suggestion-size [data-size=large]").click()');
    assert(small < medium && medium < await height('#suggestions button'));

    await page(`(() => {
      const configurations = document.querySelector('#configuration-select');
      configurations.value = 'new';
      configurations.dispatchEvent(new Event('change'));
      document.querySelector('#configuration-name').value = 'Vérification';
      document.querySelector('#save-configuration').click();
      const personalizedProfile = configurations.value;
      configurations.value = '1';
      configurations.dispatchEvent(new Event('change'));
      if (document.querySelector('#suggestion-personal').value !== '') throw new Error('Dictionnaire visible dans un autre profil.');
      if (document.querySelector('#suggestion-sort [aria-pressed=true]').dataset.sort !== 'context') {
        throw new Error('Mode de tri incorrect dans le profil par défaut.');
      }
      if (document.querySelector('#compute-mode [aria-pressed=true]').dataset.mode !== 'cpu') {
        throw new Error('Mode de calcul incorrect dans le profil par défaut.');
      }
      if (document.querySelector('#suggestion-line').dataset.size !== 'medium') {
        throw new Error('Taille incorrecte dans le profil par défaut.');
      }
      if (document.querySelector('#suggestion-auto-space').getAttribute('aria-checked') !== 'true') {
        throw new Error('Espace automatique désactivé dans le profil par défaut.');
      }
      configurations.value = personalizedProfile;
      configurations.dispatchEvent(new Event('change'));
    })()`);
    assert.equal(await page('document.querySelector("#suggestion-personal").value'), 'baladou\nBazarus\nbonsoir');
    assert.equal(await page('document.querySelector("#suggestion-minimum [aria-pressed=true]").dataset.letters'), '1');
    await press('#settings button[type=submit]');
    const stored = await page(`JSON.parse(localStorage.getItem('parole-libre.v1'))`);
    assert.equal(stored.flashEnabled, true);
    assert.equal(stored.keyboardLayout, 'azerty');
    const saved = await page(`JSON.parse(localStorage.getItem('parole-libre.configurations.v1'))`);
    assert.equal(saved[stored.activeConfiguration].name, 'Vérification');
    assert.equal(saved[stored.activeConfiguration].settings.suggestionLimit, 3);
    assert.equal(saved[stored.activeConfiguration].settings.suggestionSort, 'frequency');
    assert.equal(saved[stored.activeConfiguration].settings.suggestionAutoSpace, false);
    assert.equal(saved[stored.activeConfiguration].settings.computeMode, 'gpu');
    assert.equal(saved[stored.activeConfiguration].settings.suggestionSize, 'large');
    assert.deepEqual(saved[stored.activeConfiguration].settings.personalWords, ['baladou', 'Bazarus', 'bonsoir']);
    if (appUrl.startsWith('https:')) {
      const cookies = await page('document.cookie');
      assert(cookies.includes('parole-libre-settings-v1='));
    }
    await until(async () => !(await flashed()));
    const drinkCategory = '#quick-phrase-choices [data-action=phrase-category][data-value="4"]';
    await press('#open-quick-messages');
    await until(async () => !(await flashed()) && await page('!get("quick-page").hidden'));
    assert.equal(await page('quickPhraseChoices.children.length'), 8);
    await press(drinkCategory);
    const water = '#quick-phrase-choices [data-value="Je voudrais de l’eau."]';
    await until(async () => !(await flashed()) && await visible(water));
    await input('');
    await press(water);
    assert.equal(await page('message.value'), 'Je voudrais de l’eau.');
    await until(async () => !(await flashed()) && await page('get("quick-page").hidden'));
    console.log('Les huit catégories et l’insertion des phrases sont vérifiées sur la page des messages rapides.');
    console.log('Réglages et profil sauvegardés.');
    console.log('Onglet Suggestions : accès au clavier, seuil, nombre, mots personnels et exclusions vérifiés.');
  }
  if (appUrl.startsWith('file:')) {
    socket.send(JSON.stringify({ id: ++nextId, method: 'Browser.close' }));
    await sleep(250);
  }
} finally {
  socket.close();
}
