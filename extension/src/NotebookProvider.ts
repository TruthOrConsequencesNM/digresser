import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export class NotebookItem extends vscode.TreeItem {
  constructor(
    public readonly label: string,
    public readonly filename: string,
    public readonly meta: string,
  ) {
    super(label, vscode.TreeItemCollapsibleState.None);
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

export class NotebookProvider implements vscode.TreeDataProvider<NotebookItem> {
  private _onDidChangeTreeData =
    new vscode.EventEmitter<NotebookItem | undefined | null | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private readonly _sessionsDir: string;

  constructor(context: vscode.ExtensionContext) {
    this._sessionsDir = path.join(context.globalStorageUri.fsPath, 'sessions');
    fs.mkdirSync(this._sessionsDir, { recursive: true });
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  deleteSession(filename: string): void {
    try {
      const filePath = path.join(this._sessionsDir, filename);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      this.refresh();
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to delete notebook: ${e}`);
    }
  }

  getTreeItem(element: NotebookItem): vscode.TreeItem {
    return element;
  }

  getChildren(): NotebookItem[] {
    try {
      const files = fs.readdirSync(this._sessionsDir).filter(f =>
        /^[a-f0-9]{12}\.json$/.test(f)
      );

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
          } catch {
            return null;
          }
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(s => new NotebookItem(s.name, s.filename, s.meta));
    } catch {
      return [];
    }
  }
}
