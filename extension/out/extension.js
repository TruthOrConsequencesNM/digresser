"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = require("vscode");
const DigresserPanel_1 = require("./DigresserPanel");
const NotebookProvider_1 = require("./NotebookProvider");
function activate(context) {
    const provider = new DigresserPanel_1.DigresserPanel(context);
    const mapProvider = new DigresserPanel_1.MapProvider(context);
    const notebookProvider = new NotebookProvider_1.NotebookProvider(context);
    DigresserPanel_1.DigresserPanel.onSessionsChanged = () => notebookProvider.refresh();
    provider.setMapProvider(mapProvider);
    const treeView = vscode.window.createTreeView('digresser.notebooks', {
        treeDataProvider: notebookProvider,
        showCollapseAll: false,
    });
    context.subscriptions.push(treeView, vscode.window.registerWebviewViewProvider(DigresserPanel_1.DigresserPanel.viewType, provider, {
        webviewOptions: { retainContextWhenHidden: true },
    }), vscode.window.registerWebviewViewProvider(DigresserPanel_1.MapProvider.viewType, mapProvider, {
        webviewOptions: { retainContextWhenHidden: true },
    }), vscode.commands.registerCommand('digresser.open', () => {
        vscode.commands.executeCommand('digresser.chatView.focus');
    }), vscode.commands.registerCommand('digresser.newNotebook', () => {
        provider.newNotebook();
    }), vscode.commands.registerCommand('digresser.openNotebook', (filename) => {
        provider.loadNotebook(filename);
    }), vscode.commands.registerCommand('digresser.deleteNotebook', (item) => {
        vscode.window.showWarningMessage(`Delete "${item.label}"?`, { modal: true }, 'Delete').then(choice => {
            if (choice === 'Delete') {
                notebookProvider.deleteSession(item.filename);
                provider.handleSessionDeleted(item.filename);
            }
        });
    }));
}
function deactivate() { }
//# sourceMappingURL=extension.js.map