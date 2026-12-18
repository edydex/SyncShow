'use strict';

// Ties libre.show's window (the web app's UI, served from libreshow://app/) to the desktop:
// which church it works with (or this computer alone), the answers to its requests
// (LocalShowApi), the layout choice (this window or the classic one) and the PowerPoint switch.
//
// Settings live in <userData>/libre-show/host.json:
//   { mode: 'local' | null, layout: 'libre-show' | 'classic', powerPoint: true | false | null }

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { atomicWriteFile } = require('../project/StorageSafety');
const { LocalShowApi } = require('./LocalShowApi');
const { MemberSignIn } = require('./MemberSignIn');
const { LIBRE_SHOW_ORIGIN, createLibreShowHandler, isLibreShowUrl } = require('./UiProtocol');

const SCOPE_MEMORY_MS = 3000;
const PUSH_EVERY_MS = 15000;

/** `defaultLayout`: the layout before anyone chose one (the classic one for the older rehearsals). */
function readHostSettings(filePath, defaultLayout = 'libre-show') {
  try {
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      mode: value.mode === 'local' ? 'local' : null,
      layout: value.layout === 'classic' || value.layout === 'libre-show' ? value.layout : defaultLayout,
      powerPoint: typeof value.powerPoint === 'boolean' ? value.powerPoint : null
    };
  } catch {
    return { mode: null, layout: defaultLayout, powerPoint: null };
  }
}

class LibreShowHost {
  /**
   * @param {object} options
   * @param {string} options.userDataPath
   * @param {string} options.uiRoot the built window (assets/libre-show-ui)
   * @param {() => Promise<object|null>} options.connectionSummary the approved church connection
   * @param {(id: string) => Promise<object|null>} options.connectionWithToken the same, with its access token
   * @param {(connection: object) => boolean} options.connectionExpired
   * @param {() => Electron.WebContents|null} options.controlContents
   * @param {object} options.core the desktop's service core
   * @param {(request: Request) => Promise<Response|null>} [options.offlineAnswer]
   * @param {(bytes: Buffer, mediaType: string) => Promise<object>} [options.inspectAsset]
   * @param {() => boolean} [options.powerPointInUse] whether this install already uses PowerPoint
   * @param {() => void} [options.showLayout] opens the chosen layout in the control window
   * @param {'libre-show'|'classic'} [options.defaultLayout] before anyone chose one
   */
  constructor(options) {
    this.options = options;
    this.settingsPath = path.join(options.userDataPath, 'libre-show', 'host.json');
    this.settings = readHostSettings(this.settingsPath, options.defaultLayout === 'classic' ? 'classic' : 'libre-show');
    this.scopeMemory = null;
    this.api = new LocalShowApi({
      rootPath: path.join(options.userDataPath, 'libre-show'),
      getScope: () => this.scope(),
      core: options.core,
      loadMerge: () => import(pathToFileURL(path.join(__dirname, 'vendor', 'merge.mjs')).href),
      offlineAnswer: options.offlineAnswer || null,
      inspectAsset: options.inspectAsset || null,
      onChange: event => this.changed(event),
      localSongsRoot: path.join(options.userDataPath, 'local-presentation-songs'),
      log: options.log || console
    });
    this.handler = createLibreShowHandler({ rootPath: options.uiRoot, api: request => this.api.handle(request) });
    // "Continue with libre.church", as on the web: the one way this window signs in.
    this.memberSignIn = options.credentialStorage ? new MemberSignIn({
      rootPath: path.join(options.userDataPath, 'libre-show'),
      storage: options.credentialStorage,
      openExternal: options.openExternal,
      libreChurchUrl: options.libreChurchUrl || 'https://libre.church'
    }) : null;
    this.signedOut = false;
    this.pushTimer = null;
  }

  /** Whether the control window shows libre.show's layout (the default) or the classic one. */
  usesLibreShowLayout() {
    return this.settings.layout !== 'classic' && fs.existsSync(path.join(this.options.uiRoot, 'index.html'));
  }

  windowUrl() {
    return `${LIBRE_SHOW_ORIGIN}/`;
  }

  isWindowUrl(value) {
    return isLibreShowUrl(value);
  }

  /** PowerPoint presentations: off for new installs, on where PowerPoint was already in use. */
  powerPointEnabled() {
    if (typeof this.settings.powerPoint === 'boolean') return this.settings.powerPoint;
    try { return Boolean(this.options.powerPointInUse?.()); } catch { return false; }
  }

  async saveSettings(changes) {
    this.settings = { ...this.settings, ...changes };
    await atomicWriteFile(this.settingsPath, `${JSON.stringify(this.settings)}\n`, { rootPath: this.options.userDataPath, maximumBytes: 4096 });
    this.forget();
    await this.broadcast();
  }

  forget() {
    this.scopeMemory = null;
  }

  /**
   * The church this computer works with, with its sign-in, or this computer alone, or nobody yet.
   * Signed in with libre.church comes first; a computer approved the older way still works.
   */
  async scope() {
    if (this.scopeMemory && Date.now() - this.scopeMemory.at < SCOPE_MEMORY_MS) return this.scopeMemory.value;
    let value = null;
    const member = await this.memberSignIn?.current().catch(() => null);
    if (member) {
      value = { kind: 'church', connection: {
        kind: 'member', id: member.church.origin, baseUrl: `${member.church.origin}/`, apiBaseUrl: member.church.apiBaseUrl, serverName: member.church.name,
        accessToken: member.session.token, member: member.session.member || {}, expired: this.signedOut || this.memberSignIn.expired(member)
      } };
    }
    const summary = value ? null : await this.options.connectionSummary().catch(() => null);
    if (summary) {
      const connection = await this.options.connectionWithToken(summary.id).catch(() => null);
      if (connection?.accessToken) value = { kind: 'church', connection: { ...summary, kind: 'device', accessToken: connection.accessToken, expired: this.options.connectionExpired(summary) } };
    }
    if (!value && this.settings.mode === 'local') value = { kind: 'local' };
    this.scopeMemory = { at: Date.now(), value };
    return value;
  }

  /** What the window needs to know: never the sign-in itself. */
  async state() {
    const scope = await this.scope();
    const space = scope ? this.api.space(scope) : null;
    const common = {
      layout: this.settings.layout,
      features: { powerPoint: this.powerPointEnabled() },
      online: space ? (space.kind === 'church' ? this.api.connected(space) : null) : null
    };
    if (scope?.kind === 'church') {
      const { connection } = scope;
      const account = connection.kind === 'member' ? connection.member || {} : connection.account || {};
      let webOrigin = '';
      try { webOrigin = new URL(connection.baseUrl).origin; } catch { /* left empty */ }
      return {
        ...common,
        mode: 'church',
        signIn: connection.kind === 'member' ? 'libre-church' : 'approval',
        church: { id: String(connection.serverId || connection.id), name: connection.serverName || 'Your church', origin: LIBRE_SHOW_ORIGIN, apiBaseUrl: `${LIBRE_SHOW_ORIGIN}/api`, webOrigin },
        member: { id: `church:${webOrigin}:${account.id ?? account.email ?? 'member'}`, displayName: account.displayName || account.name || account.email || '', email: account.email || '' },
        expired: Boolean(connection.expired)
      };
    }
    if (scope?.kind === 'local') {
      return {
        ...common,
        mode: 'local',
        church: { id: 'this-computer', name: 'This computer', origin: LIBRE_SHOW_ORIGIN, apiBaseUrl: `${LIBRE_SHOW_ORIGIN}/api`, webOrigin: '' },
        member: { id: 'local', displayName: '' }
      };
    }
    return { ...common, mode: null, church: null, member: null };
  }

  async broadcast() {
    const contents = this.options.controlContents();
    if (!contents || contents.isDestroyed() || !isLibreShowUrl(contents.getURL())) return;
    contents.send('libreShow:stateChanged', await this.state());
  }

  changed(event) {
    const contents = this.options.controlContents();
    // The church refused the sign-in (signed out on libre.church, or a month went by): sign in again.
    if (event.type === 'signedOut' && !this.signedOut) { this.signedOut = true; this.forget(); void this.broadcast(); }
    if (event.type === 'connection') void this.broadcast();
    if (contents && !contents.isDestroyed() && isLibreShowUrl(contents.getURL())) contents.send('libreShow:changed', event);
  }

  /** IPC for the window. Every handler checks the sender is the control window. */
  register(ipcMain, requireControlSender) {
    ipcMain.handle('libreShow:state', async event => { requireControlSender(event); return this.state(); });
    ipcMain.handle('libreShow:refresh', async event => {
      requireControlSender(event);
      this.forget();
      const state = await this.state();
      await this.broadcast();
      return state;
    });
    ipcMain.handle('libreShow:useLocally', async event => {
      requireControlSender(event);
      await this.saveSettings({ mode: 'local' });
      return this.state();
    });
    ipcMain.handle('libreShow:setLayout', async (event, layout) => {
      requireControlSender(event);
      if (!['libre-show', 'classic'].includes(layout)) throw new TypeError('Choose libre-show or classic.');
      await this.saveSettings({ layout });
      // The control window opens the chosen layout (the classic one has its own way back).
      this.options.showLayout?.();
      return this.state();
    });
    ipcMain.handle('libreShow:setPowerPoint', async (event, enabled) => {
      requireControlSender(event);
      if (typeof enabled !== 'boolean') throw new TypeError('PowerPoint is on or off.');
      await this.saveSettings({ powerPoint: enabled });
      return this.state();
    });
    ipcMain.handle('libreShow:signIn', async event => {
      requireControlSender(event);
      if (!this.memberSignIn) throw new Error('Signing in is not available in this build.');
      const { done } = await this.memberSignIn.start();
      await done;
      this.signedOut = false;
      this.forget();
      await this.broadcast();
      void this.api.warm().catch(() => {});
      return this.state();
    });
    ipcMain.handle('libreShow:signInCancel', async event => {
      requireControlSender(event);
      this.memberSignIn?.cancel();
      return true;
    });
    ipcMain.handle('libreShow:signOut', async event => {
      requireControlSender(event);
      await this.memberSignIn?.forget();
      this.signedOut = false;
      this.forget();
      await this.broadcast();
      return this.state();
    });
    ipcMain.handle('libreShow:sendNow', async event => {
      requireControlSender(event);
      await this.api.pushPending();
      return this.state();
    });
  }

  /** Keeps sending what was saved here while offline, and keeps a copy ready for Sunday. */
  start() {
    if (this.pushTimer) return;
    let songsWarmedAt = 0;
    const warm = () => {
      const songsToo = Date.now() - songsWarmedAt > 12 * 3600000;
      return this.api.warm(null, { songsToo })
        .then(() => { if (songsToo) songsWarmedAt = Date.now(); })
        .catch(error => this.options.log?.warn?.('[libre.show] Keeping a copy failed:', error?.message));
    };
    setTimeout(warm, 15000).unref?.();
    this.warmTimer = setInterval(warm, 30 * 60000);
    this.warmTimer.unref?.();
    this.pushTimer = setInterval(() => {
      void (async () => {
        const space = await this.api.currentSpace().catch(() => null);
        if (!space || space.kind !== 'church') return;
        // Offline: one quiet look at the list tells whether the church answers again.
        if (!this.api.online(space)) space.offlineUntil = 0;
        if ((await space.store.pending()).length) await this.api.pushPending(space);
      })().catch(error => this.options.log?.warn?.('[libre.show] Sync round failed:', error?.message));
    }, PUSH_EVERY_MS);
    this.pushTimer.unref?.();
  }
}

module.exports = { LibreShowHost, readHostSettings };
