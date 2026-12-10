const $ = id => document.getElementById(id);
const base = document.querySelector('main').dataset.base;
const audio = $('audio');
const seek = $('seek');
const status = $('status');
const playbackStatus = $('play-status');
const recordingSearch = $('recording-search');
const searchScope = $('search-scope');
const clearSearch = $('clear-search');
const searchStatus = $('search-status');
const songsTab = $('songs-tab');
const tabs = [songsTab, $('setlists-tab')];
const setNameDialog = $('set-name-dialog');
const setNameForm = $('set-name-form');
const saveSetName = $('save-set-name');
let library = { tracks: [], setlists: [], available: true };
let tracks = new Map();
let folder = '';
let selectedId;
let editingSetlist = false;
let relinkId;
let busy = false;
let current;
let queue;
let position = 0;
let repeat = false;
let a = null;
let b = null;
let frame = 0;
let playbackRequest = 0;

function selectTab(activeTab) {
  for (const tab of tabs) {
    const selected = tab === activeTab;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !selected;
  }
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', event => {
    let nextTab;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
        nextTab = tabs[1 - index];
        break;
      case 'Home':
        nextTab = tabs[0];
        break;
      case 'End':
        nextTab = tabs[tabs.length - 1];
        break;
      default:
        return;
    }
    event.preventDefault();
    selectTab(nextTab);
    nextTab.focus();
  });
}

function clock(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

async function request(body) {
  const response = await fetch(base + '/api', body && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

function applySnapshot(snapshot) {
  library = snapshot;
  tracks = new Map(library.tracks.map(track => [track.id, track]));
  if (!selected()) selectedId = library.setlists[0]?.id;
}

async function update(action, success = '', renderAfter = render) {
  if (busy) return;
  busy = true;
  $('refresh').disabled = true;
  if (renderAfter === render) status.textContent = '';
  let saved = false;
  try {
    await action();
    saved = true;
    status.textContent = library.available ? success : 'Music folder unavailable. Saved catalog and setlists are intact.';
  } catch (error) {
    status.textContent = error.message;
    if (error.status === 409) {
      try {
        applySnapshot(await request());
      } catch {
        status.textContent = 'This setlist changed on another device. Use Refresh library to reload it.';
      }
    }
  } finally {
    busy = false;
    $('refresh').disabled = false;
    if (saved) renderAfter();
    else render();
  }
}

function selected() {
  return library.setlists.find(list => list.id === selectedId);
}

function save(setlist, afterSave, renderAfter) {
  return update(async () => {
    const saved = await request({ action: 'save', setlist });
    const index = library.setlists.findIndex(list => list.id === saved.id);
    if (index === -1) library.setlists.push(saved);
    else library.setlists[index] = saved;
    selectedId = saved.id;
    afterSave?.();
  }, 'Setlist saved.', renderAfter);
}

function button(text, action, { label, icon, disabled = false } = {}) {
  const element = document.createElement('button');
  element.type = 'button';
  if (icon) {
    const symbol = document.createElement('span');
    symbol.className = 'button-icon';
    symbol.setAttribute('aria-hidden', 'true');
    symbol.textContent = icon;
    element.append(symbol);
  }
  if (text) element.append(text);
  else element.title = label;
  element.disabled = disabled;
  if (label) element.setAttribute('aria-label', label);
  element.addEventListener('click', action);
  return element;
}

function empty(text) {
  const row = document.createElement('li');
  row.className = 'empty';
  row.textContent = text;
  return row;
}

function folderName(path) {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')).replaceAll('/', ' / ') : 'Music';
}

function trackDetails(track) {
  return [track.artist, folderName(track.path), clock(track.duration)].filter(Boolean).join(' · ');
}

function trackRow(track, missing = false, pathVisible = true) {
  const row = document.createElement('li');
  const details = document.createElement('div');
  details.className = 'track-text';
  const title = document.createElement('strong');
  title.textContent = track.title;
  const context = document.createElement('small');
  const take = track.path.split('/').at(-1);
  const description = pathVisible ? trackDetails(track) : [track.artist, clock(track.duration)].filter(Boolean).join(' · ');
  context.textContent = [missing && 'Missing', take !== track.title && take, description].filter(Boolean).join(' · ');
  details.append(title, context);
  row.append(details);
  return row;
}

function renderLibrary() {
  const crumbs = $('breadcrumbs');
  crumbs.replaceChildren();
  const parts = folder ? folder.slice(0, -1).split('/') : [];
  const names = ['Music', ...parts];
  names.forEach((name, index) => {
    if (index) crumbs.append(' / ');
    if (index === names.length - 1) {
      const label = document.createElement('span');
      label.setAttribute('aria-current', 'location');
      label.textContent = name;
      crumbs.append(label);
    } else {
      const path = parts.slice(0, index).join('/');
      crumbs.append(button(name, () => browse(path ? path + '/' : '')));
    }
  });

  const list = $('library');
  const query = recordingSearch.value.trim().toLowerCase();
  const terms = query ? query.split(/\s+/) : [];
  const searchAll = terms.length > 0 && searchScope.value === 'all';
  const folders = new Set();
  const files = [];
  for (const track of library.tracks) {
    if (!track.present || (!searchAll && !track.path.startsWith(folder))) continue;
    const path = searchAll ? track.path : track.path.slice(folder.length);
    const slash = path.indexOf('/');
    if (!searchAll && slash !== -1) {
      folders.add(path.slice(0, slash));
      continue;
    }
    if (query) {
      const searchable = [track.title, track.artist, path].join(' ').toLowerCase();
      if (!terms.every(term => searchable.includes(term))) continue;
    }
    files.push(track);
  }
  clearSearch.hidden = !recordingSearch.value;
  searchStatus.hidden = !query;
  if (query) {
    const noMatches = searchAll ? 'No matching songs.' : 'No matching songs in this folder.';
    searchStatus.textContent = files.length
      ? files.length + (files.length === 1 ? ' matching song' : ' matching songs')
      : noMatches;
  }
  list.replaceChildren();
  for (const name of [...folders].sort((left, right) => left.localeCompare(right))) {
    const row = document.createElement('li');
    row.className = 'folder';
    row.append(button(name, () => browse(folder + name + '/')));
    list.append(row);
  }
  for (const track of files) {
    const row = trackRow(track, false, searchAll);
    row.classList.toggle('active', current?.id === track.id);
    row.append(button('', () => {
      queue = null;
      playTrack(track);
    }, { icon: '▶︎', label: 'Play ' + track.title }));
    const setlist = selected();
    if (setlist) {
      row.append(button(relinkId ? 'Use this take' : '', () => {
        const entries = [...setlist.entries];
        const slot = entries.findIndex(entry => entry.id === relinkId);
        if (slot >= 0) entries[slot] = { id: relinkId, trackId: track.id };
        else entries.push({
          id: btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))),
          trackId: track.id,
        });
        save({ ...setlist, entries });
      }, { icon: relinkId ? '✓' : '+', label: (relinkId ? 'Relink to ' : 'Add ') + track.title }));
    }
    list.append(row);
  }
  if (query && !searchAll && !files.length) {
    const row = document.createElement('li');
    row.append(button('Search all songs', () => {
      searchScope.value = 'all';
      renderLibrary();
      recordingSearch.focus();
    }));
    list.append(row);
  }
  if (!query && !folders.size && !files.length) list.append(empty('No songs in this folder.'));
}

function browse(path) {
  folder = path;
  searchScope.value = 'folder';
  renderLibrary();
}

function updateEntryPosition(row, index, count) {
  row.firstElementChild.textContent = (index + 1) + '.';
  const [up, down, remove] = row.lastElementChild.children;
  const slot = 'slot ' + (index + 1);
  up.disabled = index === 0;
  down.disabled = index === count - 1;
  for (const [control, label] of [[up, 'Move ' + slot + ' up'], [down, 'Move ' + slot + ' down'], [remove, 'Remove ' + slot]]) {
    control.setAttribute('aria-label', label);
    if (control.title) control.title = label;
  }
  row.querySelector('.relink-entry')?.setAttribute('aria-label', 'Relink ' + slot);
}

function moveEntry(row, offset, control) {
  const setlist = selected();
  const list = $('entries');
  const rows = Array.from(list.children);
  const index = rows.indexOf(row);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= rows.length) return;
  const entries = [...setlist.entries];
  [entries[index], entries[target]] = [entries[target], entries[index]];
  save({ ...setlist, entries }, undefined, () => {
    if (!editingSetlist || !row.isConnected || !rows[target].isConnected) {
      render();
      return;
    }
    const restoreFocus = document.activeElement === control;
    list.insertBefore(row, offset < 0 ? rows[target] : rows[target].nextSibling);
    updateEntryPosition(row, target, entries.length);
    updateEntryPosition(rows[target], index, entries.length);
    if (restoreFocus) {
      const [up, down] = row.lastElementChild.children;
      (control.disabled ? (offset < 0 ? down : up) : control).focus({ preventScroll: true });
    }
  });
}

function renderSets() {
  const setlist = selected();
  const picker = $('set-picker');
  picker.disabled = !setlist;
  picker.replaceChildren(...(setlist
    ? library.setlists.map(item => new Option(item.name, item.id))
    : [new Option('No setlists')]));
  const editToggle = $('toggle-set-edit');
  editToggle.hidden = !setlist;
  $('set-summary').hidden = !setlist;
  const list = $('entries');
  list.replaceChildren();
  const note = $('relink-note');
  note.hidden = true;
  if (!setlist) {
    list.append(empty('Create a setlist to add recordings.'));
    return;
  }
  picker.value = setlist.id;
  editToggle.firstElementChild.textContent = editingSetlist ? '✓' : '✎';
  editToggle.title = editingSetlist ? 'Done editing' : 'Edit setlist';
  editToggle.setAttribute('aria-label', editToggle.title);
  editToggle.classList.toggle('primary', editingSetlist);
  $('rename-set').hidden = !editingSetlist;
  let totalSeconds = 0;
  let unknownDurations = 0;
  for (const entry of setlist.entries) {
    const duration = tracks.get(entry.trackId)?.duration;
    if (Number.isFinite(duration)) totalSeconds += duration;
    else unknownDurations++;
  }
  const total = unknownDurations === setlist.entries.length && unknownDurations ? '—' : clock(totalSeconds);
  const qualifier = unknownDurations === 1 ? ' (1 unknown duration)'
    : unknownDurations > 1 ? ` (${unknownDurations} unknown durations)` : '';
  $('set-duration').textContent = `Total time: ${total}${qualifier}`;
  const missingSlot = setlist.entries.find(entry => entry.id === relinkId && !tracks.get(entry.trackId).present);
  relinkId = missingSlot?.id;
  note.hidden = !missingSlot;
  if (missingSlot) {
    note.replaceChildren('Choose a replacement for ' + tracks.get(missingSlot.trackId).title + ' in Songs. ',
      button('Cancel', () => {
        relinkId = null;
        render();
        recordingSearch.focus();
      }, { icon: '×' }));
  }
  if (!setlist.entries.length) list.append(empty('Add recordings from the library.'));
  setlist.entries.forEach((entry, index) => {
    const track = tracks.get(entry.trackId);
    const row = trackRow(track, !track.present);
    row.classList.toggle('active', queue?.entries[position]?.id === entry.id && queue.id === setlist.id);
    const label = 'slot ' + (index + 1);
    const number = document.createElement('span');
    number.textContent = (index + 1) + '.';
    row.prepend(number);
    if (!editingSetlist) {
      if (track.present) {
        row.append(button('', () => {
          queue = setlist;
          position = index;
          playSlot();
        }, { icon: '▶︎', label: 'Play from ' + label }));
      }
      list.append(row);
      return;
    }
    if (!track.present) {
      const relink = button('Relink', () => {
        relinkId = entry.id;
        render();
        selectTab(songsTab);
        recordingSearch.focus();
      }, { icon: '↔', label: 'Relink ' + label });
      relink.classList.add('relink-entry');
      row.append(relink);
    }
    const actions = document.createElement('div');
    actions.className = 'set-entry-actions';
    actions.append(
      button('↑', event => moveEntry(row, -1, event.currentTarget)),
      button('↓', event => moveEntry(row, 1, event.currentTarget)),
      button('', () => {
        const currentSetlist = selected();
        save({ ...currentSetlist, entries: currentSetlist.entries.filter(slot => slot.id !== entry.id) });
      }, { icon: '×', label: 'Remove ' + label }),
    );
    row.append(actions);
    updateEntryPosition(row, index, setlist.entries.length);
    list.append(row);
  });
}

function render() {
  renderSets();
  renderLibrary();
}

// Retain the same media element across tracks so a user-started set can advance.
function play() {
  const attempt = ++playbackRequest;
  playbackStatus.textContent = '';
  audio.play().catch(error => {
    if (attempt === playbackRequest && error.name !== 'AbortError') {
      playbackStatus.textContent = 'Playback could not start. Tap Play to retry.';
    }
  });
}

function playTrack(track) {
  current = track;
  a = b = null;
  audio.src = base + '/audio/' + encodeURIComponent(track.id);
  $('now-title').textContent = track.title;
  $('now-detail').textContent = [trackDetails(track), queue && queue.name + ' · ' + (position + 1) + '/' + queue.entries.length]
    .filter(Boolean).join(' · ');
  paintTransport();
  play();
  render();
}

function playSlot() {
  const track = tracks.get(queue.entries[position].trackId);
  if (!track?.present) {
    audio.pause();
    queue = null;
    playbackStatus.textContent = 'Set stopped at a missing recording. Relink it to resume.';
    render();
    return;
  }
  playTrack(track);
}

function paintTransport() {
  const total = Number.isFinite(audio.duration) ? audio.duration : current?.duration;
  const ready = audio.readyState >= 1 && Number.isFinite(total) && total > 0;
  $('elapsed').textContent = clock(audio.currentTime);
  $('duration').textContent = current ? clock(total) : '0:00';
  seek.max = ready ? total : 0;
  seek.value = audio.currentTime;
  seek.disabled = !ready;
  const toggle = $('toggle');
  toggle.disabled = !current;
  toggle.firstElementChild.textContent = audio.paused ? '▶︎' : '⏸︎';
  toggle.title = audio.paused ? 'Play' : 'Pause';
  toggle.setAttribute('aria-label', toggle.title);
  $('repeat').disabled = !current;
  $('repeat').setAttribute('aria-pressed', String(repeat));
  $('mark-a').disabled = !ready;
  $('mark-b').disabled = !ready || a === null;
  $('clear-loop').disabled = a === null;
  $('mark-a').textContent = a === null ? 'Set A' : 'A ' + clock(a);
  $('mark-b').textContent = b === null ? 'Set B' : 'B ' + clock(b);
  audio.loop = repeat && b === null;
}

function checkLoop() {
  if (!audio.paused && !audio.seeking && b !== null && audio.currentTime >= b) {
    audio.currentTime = a;
  }
}

function tick() {
  checkLoop();
  frame = requestAnimationFrame(tick);
}

audio.addEventListener('playing', () => {
  if (!frame) frame = requestAnimationFrame(tick);
});
audio.addEventListener('pause', () => {
  cancelAnimationFrame(frame);
  frame = 0;
  paintTransport();
});
audio.addEventListener('timeupdate', () => {
  checkLoop();
  paintTransport();
});
for (const event of ['loadedmetadata', 'durationchange', 'play', 'seeked', 'emptied']) {
  audio.addEventListener(event, paintTransport);
}
audio.addEventListener('error', () => {
  if (current) playbackStatus.textContent = 'This recording could not be played. Refresh the library or check the audio format.';
});
audio.addEventListener('ended', () => {
  cancelAnimationFrame(frame);
  frame = 0;
  if (b !== null || repeat) {
    audio.currentTime = b !== null ? a : 0;
    play();
  } else if (queue && position + 1 < queue.entries.length) {
    position++;
    playSlot();
  } else if (queue) {
    queue = null;
    playbackStatus.textContent = 'Set complete.';
    render();
  }
  paintTransport();
});

seek.addEventListener('input', () => {
  const seconds = Number(seek.value);
  audio.currentTime = b !== null && (seconds < a || seconds >= b) ? a : seconds;
  paintTransport();
});
$('toggle').addEventListener('click', () => audio.paused ? play() : audio.pause());
$('repeat').addEventListener('click', () => {
  repeat = !repeat;
  paintTransport();
});
$('mark-a').addEventListener('click', () => {
  a = audio.currentTime;
  b = null;
  playbackStatus.textContent = '';
  paintTransport();
});
$('mark-b').addEventListener('click', () => {
  if (a === null || audio.currentTime - a < 0.1) {
    playbackStatus.textContent = 'Set B at least 0.1 seconds after A.';
    return;
  }
  b = audio.currentTime;
  audio.currentTime = a;
  playbackStatus.textContent = '';
  paintTransport();
});
$('clear-loop').addEventListener('click', () => {
  a = b = null;
  playbackStatus.textContent = '';
  paintTransport();
});
$('refresh').addEventListener('click', () => update(async () => {
  applySnapshot(await request({ action: 'refresh' }));
}, 'Library refreshed.'));
recordingSearch.addEventListener('input', renderLibrary);
searchScope.addEventListener('change', renderLibrary);
clearSearch.addEventListener('click', () => {
  recordingSearch.value = '';
  renderLibrary();
  recordingSearch.focus();
});
$('toggle-set-edit').addEventListener('click', () => {
  editingSetlist = !editingSetlist;
  if (!editingSetlist) relinkId = null;
  render();
});
$('set-picker').addEventListener('change', event => {
  selectedId = event.target.value;
  editingSetlist = false;
  relinkId = null;
  render();
});
function openSetNameDialog(setlist) {
  setNameForm.dataset.setlistId = setlist?.id ?? '';
  $('set-name-title').textContent = setlist ? 'Rename setlist' : 'New setlist';
  saveSetName.textContent = setlist ? 'Save' : 'Create';
  $('set-name-error').textContent = '';
  const input = setNameForm.elements.name;
  input.value = setlist?.name ?? '';
  setNameDialog.showModal();
  input.select();
}

$('create-set').addEventListener('click', () => openSetNameDialog());
$('rename-set').addEventListener('click', () => openSetNameDialog(selected()));
$('cancel-set-name').addEventListener('click', () => setNameDialog.close());
setNameDialog.addEventListener('cancel', event => {
  if (saveSetName.disabled) event.preventDefault();
});
setNameForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const id = setNameForm.dataset.setlistId;
  const setlist = id ? library.setlists.find(item => item.id === id) : { entries: [] };
  const error = $('set-name-error');
  if (!setlist) {
    error.textContent = 'This setlist is no longer available.';
    return;
  }
  error.textContent = '';
  const cancel = $('cancel-set-name');
  cancel.disabled = saveSetName.disabled = true;
  await save({ ...setlist, name: setNameForm.elements.name.value }, () => {
    if (!id) {
      editingSetlist = false;
      relinkId = null;
    }
    setNameDialog.close();
  });
  cancel.disabled = saveSetName.disabled = false;
  if (setNameDialog.open) error.textContent = status.textContent;
});

update(async () => applySnapshot(await request()));
