// All user content is written with textContent, never innerHTML.
const $ = (id) => document.getElementById(id);
let lists = [];
let items = [];
let current = null; // id of the selected list

async function api(method, url, body) {
  const res = await fetch(`/api${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'todo-app' },
    body: body && JSON.stringify(body),
  });
  if (res.status === 401) {
    location.replace('/login');
    return new Promise(() => {});
  }
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

/** Runs a user action and shows any failure at the top of the page. */
async function run(action) {
  $('error').textContent = '';
  try {
    await action();
  } catch (err) {
    $('error').textContent = err instanceof TypeError ? 'Could not reach the server. Please try again.' : err.message;
  }
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function renderLists() {
  $('lists').replaceChildren(
    ...lists.map((list) =>
      el(
        'li',
        { className: list.id === current ? 'active' : '' },
        el('button', { className: 'grow', textContent: list.name, onclick: () => run(() => select(list.id)) }),
        el('span', { className: 'count', textContent: `${list.open_count} open` })
      )
    )
  );
  $('no-lists').hidden = lists.length > 0;
  const list = lists.find((l) => l.id === current);
  $('detail').hidden = !list;
  $('pick').hidden = !!list;
  if (list) {
    $('list-name').textContent = list.name;
    $('open-count').textContent = `${list.open_count} open ${list.open_count === 1 ? 'item' : 'items'}`;
  }
}

function renderItems() {
  items.sort((a, b) => a.done - b.done || Number(a.id) - Number(b.id));
  $('items').replaceChildren(
    ...items.map((item) => {
      const box = el('input', { type: 'checkbox', checked: item.done, ariaLabel: `Done: ${item.text}` });
      box.onchange = () =>
        run(async () => {
          try {
            await api('PATCH', `/items/${item.id}`, { done: box.checked });
          } finally {
            await refresh();
          }
        });
      const edit = () => {
        const text = prompt('Edit item', item.text);
        if (text === null) return;
        run(async () => {
          await api('PATCH', `/items/${item.id}`, { text });
          await refresh();
        });
      };
      const remove = () =>
        run(async () => {
          await api('DELETE', `/items/${item.id}`);
          await refresh();
        });
      return el(
        'li',
        { className: item.done ? 'done' : '' },
        box,
        el('span', { className: 'grow', textContent: item.text }),
        el('button', { textContent: 'Edit', onclick: edit }),
        el('button', { textContent: 'Delete', className: 'danger', onclick: remove })
      );
    })
  );
}

async function refresh() {
  lists = await api('GET', '/lists');
  if (!lists.some((l) => l.id === current)) current = lists[0]?.id ?? null;
  const wanted = current;
  const loaded = wanted ? await api('GET', `/lists/${wanted}/items`) : [];
  if (wanted !== current) return; // the user switched lists while this was loading
  items = loaded;
  renderLists();
  renderItems();
}

async function select(id) {
  current = id;
  items = [];
  renderLists();
  renderItems();
  await refresh();
}

function onAdd(formId, field, action) {
  $(formId).addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    run(async () => {
      await action(form.elements[field].value);
      form.reset();
      await refresh();
    }).finally(() => (button.disabled = false));
  });
}

onAdd('new-list', 'name', async (name) => {
  current = (await api('POST', '/lists', { name })).id;
});
onAdd('new-item', 'text', (text) => api('POST', `/lists/${current}/items`, { text }));

$('rename').onclick = () => {
  const list = lists.find((l) => l.id === current);
  const name = prompt('Rename list', list.name);
  if (name === null) return;
  run(async () => {
    await api('PATCH', `/lists/${list.id}`, { name });
    await refresh();
  });
};

$('delete-list').onclick = () => {
  const list = lists.find((l) => l.id === current);
  if (!confirm(`Delete "${list.name}" and all its items? This cannot be undone.`)) return;
  run(async () => {
    await api('DELETE', `/lists/${list.id}`);
    await refresh();
  });
};

$('logout').onclick = () =>
  run(async () => {
    await api('POST', '/auth/logout');
    location.replace('/login');
  });

// Do not show cached data if the page is restored with the Back button.
window.addEventListener('pageshow', (event) => event.persisted && location.reload());

run(async () => {
  $('who').textContent = (await api('GET', '/me')).identifier;
  await refresh();
});
