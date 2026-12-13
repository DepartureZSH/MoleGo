import { serveClient } from '../client-server.mjs';
import { publisherView } from './view.mjs';
serveClient('publisher', (m) => publisherView(m.orders, m.templates, m.selectedTemplate, { workspaces: m.workspaces || [], todos: m.todos || [] }));
