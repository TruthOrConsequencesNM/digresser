"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DigresserPanel = void 0;
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const sdk_1 = require("@anthropic-ai/sdk");
const SYSTEM_BASE = 'You are running inside Digresser, a branching LLM interface embedded in VSCode. ' +
    'The interface supports interactive code execution: any ```html, ```javascript, or ```js ' +
    'code block you produce will display a ▶ Run button that executes the code in a sandboxed ' +
    'iframe directly in the browser. ' +
    'When the user asks you to draw, visualize, animate, or render anything — including Three.js ' +
    'scenes, charts, simulations, or interactive demos — always generate a self-contained ```html ' +
    'code block. Include all dependencies via CDN (e.g. three.js from unpkg or cdnjs), inline all ' +
    'JavaScript, and make it runnable with a single click. Never tell the user to save the file or ' +
    'open it separately; it will run right here.';
class DigresserPanel {
    constructor(context) {
        this._context = context;
        this._sessionsDir = path.join(context.globalStorageUri.fsPath, 'sessions');
        fs.mkdirSync(this._sessionsDir, { recursive: true });
    }
    resolveWebviewView(webviewView, _resolveContext, _token) {
        this._view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(this._context.extensionUri, 'media')],
        };
        webviewView.webview.html = this._getHtml(webviewView.webview);
        webviewView.webview.onDidReceiveMessage((msg) => this._handleMessage(msg));
        // Send workspace info so the AI knows what project is open
        const folders = vscode.workspace.workspaceFolders;
        if (folders?.length) {
            webviewView.webview.postMessage({
                type: 'workspace-info',
                name: folders[0].name,
                fsPath: folders[0].uri.fsPath,
            });
        }
    }
    openMap() {
        if (this._mapPanel) {
            this._mapPanel.reveal();
            return;
        }
        this._mapPanel = vscode.window.createWebviewPanel('digresser.map', 'Digresser Map', vscode.ViewColumn.Beside, { enableScripts: true, retainContextWhenHidden: true });
        this._mapPanel.webview.html = this._getMapHtml();
        this._mapPanel.onDidDispose(() => { this._mapPanel = undefined; });
        // Send current state to map immediately
        this._view?.webview.postMessage({ type: 'request-map-state' });
    }
    newNotebook() {
        this._view?.webview.postMessage({ type: 'new-notebook' });
    }
    loadNotebook(filename) {
        try {
            if (!/^[a-f0-9]{12}\.json$/.test(filename)) {
                throw new Error('Invalid filename');
            }
            const data = JSON.parse(fs.readFileSync(path.join(this._sessionsDir, filename), 'utf-8'));
            this._view?.webview.postMessage({ type: 'load-session', data });
        }
        catch (e) {
            vscode.window.showErrorMessage(`Failed to load notebook: ${e}`);
        }
    }
    handleSessionDeleted(filename) {
        this._view?.webview.postMessage({ type: 'session-deleted', filename });
    }
    _getAnthropicClient() {
        if (!this._anthropic) {
            const apiKey = process.env.ANTHROPIC_API_KEY ||
                vscode.workspace.getConfiguration('digresser').get('apiKey') ||
                '';
            if (!apiKey) {
                throw new Error('No Anthropic API key found. Set ANTHROPIC_API_KEY in your environment, ' +
                    'or set "digresser.apiKey" in VSCode settings.');
            }
            this._anthropic = new sdk_1.default({ apiKey });
        }
        return this._anthropic;
    }
    async _handleMessage(msg) {
        switch (msg.type) {
            case 'sessions.list':
                this._handleSessionsList(msg._id);
                break;
            case 'sessions.get':
                this._handleSessionGet(msg.filename, msg._id);
                break;
            case 'sessions.save':
                this._handleSessionSave(msg.data, msg._id);
                break;
            case 'sessions.delete':
                this._handleSessionDelete(msg.filename, msg._id);
                break;
            case 'summarize':
                await this._handleSummarize(msg.content, msg._id);
                break;
            case 'query':
                await this._handleQuery(msg.messages, msg.system, msg._id);
                break;
            case 'read-workspace-file':
                await this._handleReadFile(msg.relPath, msg._id);
                break;
            case 'map-state':
                this._mapPanel?.webview.postMessage({ type: 'map-state', ...msg });
                break;
            case 'open-map':
                this.openMap();
                break;
            case 'map-activate-thread':
                this._view?.webview.postMessage({ type: 'activate-thread', threadId: msg.threadId, split: msg.split });
                break;
        }
    }
    _handleSessionsList(id) {
        try {
            const sessions = fs.readdirSync(this._sessionsDir)
                .filter(f => /^[a-f0-9]{12}\.json$/.test(f))
                .map(f => {
                try {
                    const c = JSON.parse(fs.readFileSync(path.join(this._sessionsDir, f), 'utf-8'));
                    return { filename: f, name: c.name || 'Untitled', updatedAt: c.updatedAt || '',
                        threadCount: (c.threads || []).length, nodeCount: c.nodeCounter || 0 };
                }
                catch {
                    return null;
                }
            })
                .filter((x) => x !== null)
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            this._view?.webview.postMessage({ type: 'sessions.list.result', sessions, _id: id });
        }
        catch {
            this._view?.webview.postMessage({ type: 'sessions.list.result', sessions: [], _id: id });
        }
    }
    _handleSessionGet(filename, id) {
        try {
            if (!/^[a-f0-9]{12}\.json$/.test(filename)) {
                throw new Error('Invalid filename');
            }
            const data = JSON.parse(fs.readFileSync(path.join(this._sessionsDir, filename), 'utf-8'));
            this._view?.webview.postMessage({ type: 'sessions.get.result', data, _id: id });
        }
        catch (e) {
            this._view?.webview.postMessage({ type: 'sessions.get.result', error: String(e), _id: id });
        }
    }
    _handleSessionSave(data, id) {
        try {
            let filename = data.filename;
            if (!filename || !/^[a-f0-9]{12}\.json$/.test(filename)) {
                filename = crypto.randomBytes(6).toString('hex') + '.json';
            }
            data.filename = filename;
            data.updatedAt = new Date().toISOString();
            fs.writeFileSync(path.join(this._sessionsDir, filename), JSON.stringify(data, null, 2), 'utf-8');
            this._view?.webview.postMessage({ type: 'sessions.save.result', filename, updatedAt: data.updatedAt, _id: id });
            DigresserPanel.onSessionsChanged?.();
        }
        catch (e) {
            this._view?.webview.postMessage({ type: 'sessions.save.result', error: String(e), _id: id });
        }
    }
    _handleSessionDelete(filename, id) {
        try {
            if (!/^[a-f0-9]{12}\.json$/.test(filename)) {
                throw new Error('Invalid filename');
            }
            const p = path.join(this._sessionsDir, filename);
            if (fs.existsSync(p)) {
                fs.unlinkSync(p);
            }
            this._view?.webview.postMessage({ type: 'sessions.delete.result', _id: id });
            DigresserPanel.onSessionsChanged?.();
        }
        catch (e) {
            this._view?.webview.postMessage({ type: 'sessions.delete.result', error: String(e), _id: id });
        }
    }
    async _handleSummarize(content, id) {
        try {
            const client = this._getAnthropicClient();
            const response = await client.messages.create({
                model: 'claude-haiku-4-5-20251001',
                max_tokens: 30,
                messages: [{ role: 'user', content: 'Summarize the following in 4-6 words as a short branch label. ' +
                            'Reply ONLY with those words, no quotes, no punctuation:\n\n' +
                            content.slice(0, 3000) }],
            });
            const text = response.content.find(b => b.type === 'text')?.text || 'Branch';
            this._view?.webview.postMessage({ type: 'summarize.result', summary: text.trim(), _id: id });
        }
        catch {
            this._view?.webview.postMessage({ type: 'summarize.result', summary: 'Branch', _id: id });
        }
    }
    async _handleQuery(messages, system, id) {
        try {
            const client = this._getAnthropicClient();
            const combinedSystem = system ? SYSTEM_BASE + '\n\n' + system : SYSTEM_BASE;
            const stream = client.messages.stream({
                model: 'claude-opus-4-6',
                max_tokens: 8096,
                system: combinedSystem,
                messages,
            });
            stream.on('text', (text) => {
                this._view?.webview.postMessage({ type: 'query.chunk', text, _id: id });
            });
            const final = await stream.finalMessage();
            this._view?.webview.postMessage({
                type: 'query.done',
                usage: { input_tokens: final.usage.input_tokens, output_tokens: final.usage.output_tokens },
                _id: id,
            });
        }
        catch (e) {
            this._view?.webview.postMessage({ type: 'query.error', error: e.message || String(e), _id: id });
        }
    }
    async _handleReadFile(relPath, id) {
        try {
            const folders = vscode.workspace.workspaceFolders;
            if (!folders?.length) {
                throw new Error('No workspace open');
            }
            // Resolve relative to workspace root, reject path traversal
            const resolved = path.resolve(folders[0].uri.fsPath, relPath);
            if (!resolved.startsWith(folders[0].uri.fsPath)) {
                throw new Error('Path outside workspace');
            }
            const content = fs.readFileSync(resolved, 'utf-8');
            this._view?.webview.postMessage({ type: 'read-workspace-file.result', content, _id: id });
        }
        catch (e) {
            this._view?.webview.postMessage({ type: 'read-workspace-file.result', error: String(e), _id: id });
        }
    }
    _getMapHtml() {
        const nonce = crypto.randomBytes(16).toString('base64');
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' https://unpkg.com; style-src 'unsafe-inline';">
<title>Digresser Map</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: var(--vscode-editor-background, #1e1e1e); color: var(--vscode-editor-foreground, #d4d4d4); font-family: var(--vscode-font-family, sans-serif); overflow: hidden; width: 100vw; height: 100vh; }
  canvas { display: block; }
  #hint { position: fixed; bottom: 10px; left: 12px; font-size: 10px; opacity: 0.4; }
</style>
</head>
<body>
<div id="hint">Scroll to zoom · Drag to pan · Click node to switch thread · Ctrl+click to split</div>
<script nonce="${nonce}" src="https://unpkg.com/three@0.160.0/build/three.min.js"></script>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  let threads = [], activeThreadId = null, splitThreadId = null;

  const TNODE_W = 180, TNODE_H = 90, TNODE_GAP = 24, TCOL_W = 260, PAD_X = 40, PAD_Y = 40;
  const SPLIT_CLR = '#2e9a2e';
  const EDGE_PALETTE = [0x2080a0, 0x7050a0, 0x208080, 0xa07020, 0xa04040, 0x4060c0];

  let scene, camera, renderer, raycaster;
  let camTX = 200, camTY = -150, camTZ = 650;
  let isPanning = false, panX0, panY0, camX0, camY0;

  function init() {
    scene = new THREE.Scene();
    scene.background = new THREE.Color(getComputedStyle(document.body).getPropertyValue('--vscode-editor-background') || '#1e1e1e');
    scene.add(new THREE.AmbientLight(0xffffff, 1.5));
    const dLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dLight.position.set(2, 3, 5); scene.add(dLight);
    camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 1, 4000);
    camera.position.set(camTX, camTY, camTZ);
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(innerWidth, innerHeight);
    document.body.appendChild(renderer.domElement);
    raycaster = new THREE.Raycaster();

    let downX = 0, downY = 0, downCtrl = false;
    renderer.domElement.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      downX = e.clientX; downY = e.clientY; downCtrl = e.ctrlKey || e.metaKey;
      isPanning = true; panX0 = e.clientX; panY0 = e.clientY; camX0 = camTX; camY0 = camTY;
    });
    window.addEventListener('mousemove', e => {
      if (!isPanning) return;
      const f = camTZ / 600;
      camTX = camX0 - (e.clientX - panX0) * f * 0.85;
      camTY = camY0 + (e.clientY - panY0) * f * 0.85;
    });
    window.addEventListener('mouseup', e => {
      if (!isPanning) return;
      isPanning = false;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObjects(scene.children, true);
      for (const hit of hits) {
        if (hit.object.userData.threadId) {
          vscode.postMessage({ type: 'map-activate-thread', threadId: hit.object.userData.threadId, split: downCtrl });
          return;
        }
      }
    });
    renderer.domElement.addEventListener('wheel', e => {
      e.preventDefault();
      camTZ = Math.max(80, Math.min(2500, camTZ + e.deltaY * 0.8));
    }, { passive: false });

    window.addEventListener('resize', () => {
      camera.aspect = innerWidth / innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(innerWidth, innerHeight);
    });

    animate();
  }

  function animate() {
    requestAnimationFrame(animate);
    camera.position.x += (camTX - camera.position.x) * 0.075;
    camera.position.y += (camTY - camera.position.y) * 0.075;
    camera.position.z += (camTZ - camera.position.z) * 0.075;
    camera.lookAt(camera.position.x, camera.position.y, 0);
    renderer.render(scene, camera);
  }

  function _rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x+r,y); ctx.lineTo(x+w-r,y); ctx.arcTo(x+w,y,x+w,y+r,r);
    ctx.lineTo(x+w,y+h-r); ctx.arcTo(x+w,y+h,x+w-r,y+h,r);
    ctx.lineTo(x+r,y+h); ctx.arcTo(x,y+h,x,y+h-r,r);
    ctx.lineTo(x,y+r); ctx.arcTo(x,y,x+r,y,r);
    ctx.closePath();
  }

  function wrapText(ctx, text, maxWidth) {
    const words = text.split(' '), lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (ctx.measureText(t).width <= maxWidth) { cur = t; }
      else { if (cur) lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  function makeNodeTex(title, isActive, isSplit) {
    const CW = 360, CH = 180;
    const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH;
    const ctx = cv.getContext('2d'); ctx.clearRect(0,0,CW,CH);
    const fg = getComputedStyle(document.body).getPropertyValue('--vscode-editor-foreground') || '#d4d4d4';
    const accent = getComputedStyle(document.body).getPropertyValue('--vscode-button-background') || '#0e639c';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillStyle = isActive ? accent : (isSplit ? SPLIT_CLR : fg);
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    wrapText(ctx, title, CW - 16).slice(0, 2).forEach((line, i) => ctx.fillText(line, CW/2, 4 + i*32));
    const rTop = 68, rP = 6, rW = CW - rP*2, rH = CH - rTop - rP, rR = 20;
    ctx.fillStyle = isActive ? 'rgba(14,99,156,0.15)' : (isSplit ? 'rgba(46,154,46,0.10)' : 'rgba(255,255,255,0.05)');
    _rr(ctx, rP, rTop, rW, rH, rR); ctx.fill();
    ctx.strokeStyle = isActive ? accent : (isSplit ? SPLIT_CLR : 'rgba(255,255,255,0.2)');
    ctx.lineWidth = isActive || isSplit ? 2.5 : 1.5;
    if (!isActive && !isSplit) ctx.setLineDash([6,4]);
    _rr(ctx, rP, rTop, rW, rH, rR); ctx.stroke();
    ctx.setLineDash([]);
    const t = new THREE.CanvasTexture(cv); t.needsUpdate = true; return t;
  }

  function computeLayout() {
    const UNIT = TNODE_H + TNODE_GAP;
    const childrenOf = new Map();
    for (const t of threads) {
      const key = t.parentThreadId ?? null;
      if (!childrenOf.has(key)) childrenOf.set(key, []);
      childrenOf.get(key).push(t);
    }
    function leafCount(id) {
      const ch = childrenOf.get(id) || [];
      return ch.length ? ch.reduce((s,c) => s + leafCount(c.id), 0) : 1;
    }
    function place(t, x, startY) {
      const ch = childrenOf.get(t.id) || [];
      t._mapX = x;
      if (!ch.length) { t._mapY = startY; return startY + UNIT; }
      let cy = startY;
      for (const c of ch) cy = place(c, x + TCOL_W, cy);
      const firstMid = ch[0]._mapY + TNODE_H/2, lastMid = ch[ch.length-1]._mapY + TNODE_H/2;
      t._mapY = (firstMid + lastMid)/2 - TNODE_H/2;
      return cy;
    }
    const roots = childrenOf.get(null) || [];
    let y = PAD_Y;
    for (const root of roots) { place(root, PAD_X, y); y += leafCount(root.id) * UNIT; }
  }

  function addEdgeMesh(x1, y1, x2, y2, color) {
    const dx = x2-x1, dy = y2-y1, len = Math.sqrt(dx*dx+dy*dy);
    if (len < 1) return;
    const geo = new THREE.PlaneGeometry(len, 3);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set((x1+x2)/2, (y1+y2)/2, 0.5);
    mesh.rotation.z = Math.atan2(dy, dx);
    scene.add(mesh);
  }

  function render() {
    if (!scene) return;
    computeLayout();
    scene.traverse(obj => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach(m => { if (m.map) m.map.dispose(); m.dispose(); });
      obj.geometry.dispose();
    });
    while (scene.children.length > 2) scene.remove(scene.children[2]); // keep lights

    for (const t of threads) {
      if (t.parentThreadId == null || t._mapX === undefined) continue;
      const p = threads.find(x => x.id === t.parentThreadId);
      if (!p || p._mapX === undefined) continue;
      const idx = threads.indexOf(p);
      addEdgeMesh(p._mapX + TNODE_W, -(p._mapY + TNODE_H/2), t._mapX, -(t._mapY + TNODE_H/2), EDGE_PALETTE[idx % EDGE_PALETTE.length]);
    }

    for (const t of threads) {
      if (t._mapX === undefined) continue;
      const isActive = t.id === activeThreadId, isSplit = t.id === splitThreadId;
      const tex = makeNodeTex(t.summary || t.title || 'Thread', isActive, isSplit);
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(TNODE_W, TNODE_H, 0.1),
        [new THREE.MeshLambertMaterial({color:0x888888}), new THREE.MeshLambertMaterial({color:0x888888}),
         new THREE.MeshLambertMaterial({color:0x888888}), new THREE.MeshLambertMaterial({color:0x888888}),
         new THREE.MeshBasicMaterial({map:tex,transparent:true}), new THREE.MeshLambertMaterial({color:0x666666})]
      );
      mesh.position.set(t._mapX + TNODE_W/2, -(t._mapY + TNODE_H/2), 0);
      mesh.userData = { threadId: t.id };
      scene.add(mesh);
    }

    // Focus camera on active thread
    const active = threads.find(t => t.id === activeThreadId);
    if (active && active._mapX !== undefined) {
      camTX = active._mapX + TNODE_W/2;
      camTY = -(active._mapY + TNODE_H/2);
    }
  }

  window.addEventListener('message', e => {
    const msg = e.data;
    if (msg.type === 'map-state') {
      threads = msg.threads || [];
      activeThreadId = msg.activeThreadId;
      splitThreadId = msg.splitThreadId;
      render();
    }
  });

  init();
</script>
</body>
</html>`;
    }
    _getHtml(webview) {
        const htmlPath = vscode.Uri.joinPath(this._context.extensionUri, 'media', 'webview.html');
        let html = fs.readFileSync(htmlPath.fsPath, 'utf-8');
        const nonce = crypto.randomBytes(16).toString('base64');
        html = html.replace(/\{\{nonce\}\}/g, nonce);
        html = html.replace(/\{\{cspSource\}\}/g, webview.cspSource);
        return html;
    }
}
exports.DigresserPanel = DigresserPanel;
DigresserPanel.viewType = 'digresser.chatView';
//# sourceMappingURL=DigresserPanel.js.map