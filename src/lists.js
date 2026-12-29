const express = require('express');
const { HttpError, requireText, parseId } = require('./http');

// Every query below is scoped to req.user.id. Another user's list or item
// gives the same 404 as one that does not exist.
function listsRouter(pool) {
  const router = express.Router();

  async function one(sql, params) {
    const { rows } = await pool.query(sql, params);
    if (!rows[0]) throw new HttpError(404, 'Not found.');
    return rows[0];
  }

  router.get('/me', (req, res) => res.json({ identifier: req.user.identifier }));

  router.get('/lists', async (req, res) => {
    const { rows } = await pool.query(
      `SELECT l.id, l.name, COUNT(i.id) FILTER (WHERE NOT i.done)::int AS open_count
       FROM lists l LEFT JOIN items i ON i.list_id = l.id
       WHERE l.user_id = $1 GROUP BY l.id ORDER BY l.id`,
      [req.user.id]
    );
    res.json(rows);
  });

  router.post('/lists', async (req, res) => {
    const name = requireText(req.body?.name, 'List name', 100);
    const list = await one('INSERT INTO lists (user_id, name) VALUES ($1, $2) RETURNING id, name', [req.user.id, name]);
    res.status(201).json({ ...list, open_count: 0 });
  });

  router.patch('/lists/:id', async (req, res) => {
    const id = parseId(req.params.id);
    const name = requireText(req.body?.name, 'List name', 100);
    res.json(await one('UPDATE lists SET name = $1 WHERE id = $2 AND user_id = $3 RETURNING id, name', [name, id, req.user.id]));
  });

  router.delete('/lists/:id', async (req, res) => {
    await one('DELETE FROM lists WHERE id = $1 AND user_id = $2 RETURNING id', [parseId(req.params.id), req.user.id]);
    res.status(204).end();
  });

  router.get('/lists/:id/items', async (req, res) => {
    const list = await one('SELECT id FROM lists WHERE id = $1 AND user_id = $2', [parseId(req.params.id), req.user.id]);
    const { rows } = await pool.query('SELECT id, text, done FROM items WHERE list_id = $1 ORDER BY done, id', [list.id]);
    res.json(rows);
  });

  router.post('/lists/:id/items', async (req, res) => {
    const id = parseId(req.params.id);
    const text = requireText(req.body?.text, 'Item text', 500);
    const item = await one(
      `INSERT INTO items (list_id, text)
       SELECT id, $1 FROM lists WHERE id = $2 AND user_id = $3
       RETURNING id, text, done`,
      [text, id, req.user.id]
    );
    res.status(201).json(item);
  });

  router.patch('/items/:id', async (req, res) => {
    const id = parseId(req.params.id);
    const { text, done } = req.body || {};
    if (text === undefined && done === undefined) throw new HttpError(400, 'Nothing to update.');
    if (done !== undefined && typeof done !== 'boolean') throw new HttpError(400, 'Done must be true or false.');
    const newText = text === undefined ? null : requireText(text, 'Item text', 500);
    res.json(
      await one(
        `UPDATE items i SET text = COALESCE($1, i.text), done = COALESCE($2, i.done)
         FROM lists l WHERE i.list_id = l.id AND i.id = $3 AND l.user_id = $4
         RETURNING i.id, i.text, i.done`,
        [newText, done ?? null, id, req.user.id]
      )
    );
  });

  router.delete('/items/:id', async (req, res) => {
    await one(
      `DELETE FROM items i USING lists l
       WHERE i.list_id = l.id AND i.id = $1 AND l.user_id = $2 RETURNING i.id`,
      [parseId(req.params.id), req.user.id]
    );
    res.status(204).end();
  });

  return router;
}

module.exports = { listsRouter };
