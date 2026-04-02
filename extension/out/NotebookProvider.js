"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotebookProvider = exports.NotebookItem = void 0;
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
class NotebookItem extends vscode.TreeItem {
    constructor(label, filename, meta) {
        super(label, vscode.TreeItemCollapsibleState.None);
        this.label = label;
        this.filename = filename;
        this.meta = meta;
        this.description = meta;
        this.tooltip = `${label}\n${meta}`;
        this.command = {
            command: 'digresser.openNotebook',
            title: 'Open Notebook',
            arguments: [filename],
        };
        this.contextValue = 'notebook';
        this.iconPath = new vscode.ThemeIcon('notebook');
    }
}
exports.NotebookItem = NotebookItem;
class NotebookProvider {
    constructor(context) {
        this._onDidChangeTreeData = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChangeTreeData.event;
        this._sessionsDir = path.join(context.globalStorageUri.fsPath, 'sessions');
        fs.mkdirSync(this._sessionsDir, { recursive: true });
    }
    refresh() {
        this._onDidChangeTreeData.fire();
    }
    deleteSession(filename) {
        try {
            const filePath = path.join(this._sessionsDir, filename);
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
            this.refresh();
        }
        catch (e) {
            vscode.window.showErrorMessage(`Failed to delete notebook: ${e}`);
        }
    }
    getTreeItem(element) {
        return element;
    }
    getChildren() {
        try {
            const files = fs.readdirSync(this._sessionsDir).filter(f => /^[a-f0-9]{12}\.json$/.test(f));
            return files
                .map(f => {
                try {
                    const raw = fs.readFileSync(path.join(this._sessionsDir, f), 'utf-8');
                    const content = JSON.parse(raw);
                    const name = content.name || 'Untitled';
                    const threads = (content.threads || []).length;
                    const updated = content.updatedAt
                        ? new Date(content.updatedAt).toLocaleDateString()
                        : '';
                    const meta = `${threads} thread${threads !== 1 ? 's' : ''} · ${updated}`;
                    return { filename: f, name, meta, updatedAt: content.updatedAt || '' };
                }
                catch {
                    return null;
                }
            })
                .filter((x) => x !== null)
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                .map(s => new NotebookItem(s.name, s.filename, s.meta));
        }
        catch {
            return [];
        }
    }
}
exports.NotebookProvider = NotebookProvider;
//# sourceMappingURL=NotebookProvider.js.map