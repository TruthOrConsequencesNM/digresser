import * as vscode from 'vscode';
import { DigresserPanel, MapProvider } from './DigresserPanel';
import { NotebookProvider, NotebookItem } from './NotebookProvider';

export function activate(context: vscode.ExtensionContext) {
  const provider = new DigresserPanel(context);
  const mapProvider = new MapProvider(context);
  const notebookProvider = new NotebookProvider(context);

  DigresserPanel.onSessionsChanged = () => notebookProvider.refresh();
  provider.setMapProvider(mapProvider);

  const treeView = vscode.window.createTreeView('digresser.notebooks', {
    treeDataProvider: notebookProvider,
    showCollapseAll: false,
  });

  context.subscriptions.push(
    treeView,

    vscode.window.registerWebviewViewProvider(DigresserPanel.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),

    vscode.window.registerWebviewViewProvider(MapProvider.viewType, mapProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),

    vscode.commands.registerCommand('digresser.open', () => {
      vscode.commands.executeCommand('digresser.chatView.focus');
    }),

    vscode.commands.registerCommand('digresser.newNotebook', () => {
      provider.newNotebook();
    }),

    vscode.commands.registerCommand('digresser.openNotebook', (filename: string) => {
      provider.loadNotebook(filename);
    }),

    vscode.commands.registerCommand('digresser.deleteNotebook', (item: NotebookItem) => {
      vscode.window.showWarningMessage(
        `Delete "${item.label}"?`, { modal: true }, 'Delete'
      ).then(choice => {
        if (choice === 'Delete') {
          notebookProvider.deleteSession(item.filename);
          provider.handleSessionDeleted(item.filename);
        }
      });
    })
  );
}

export function deactivate() {}
