import { serveClient } from '../client-server.mjs';
import { fulfillerView } from './view.mjs';
serveClient('fulfiller', (m) => fulfillerView(m.orders, { sub: m.actor, query: m.query }, m.reputation, { workspaces: m.workspaces || [], todos: m.todos || [] }));
