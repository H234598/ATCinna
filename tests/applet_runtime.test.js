#!/usr/bin/env node

"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const APPLET_PATH = path.join(__dirname, "..", "atcinna@H234598", "applet.js");

let constructors = 0;
let nextSignalId = 1;
let stageFocus = null;
const pendingProcesses = [];
const removedSources = [];

class Actor {
    constructor() {
        this.visible = true;
        this.reactive = true;
        this.destroyed = false;
    }

    show() { this.visible = true; }
    hide() { this.visible = false; }
    add_style_class_name() {}
    remove_style_class_name() {}
    contains(actor) { return actor === this; }
    grab_key_focus() { stageFocus = this; }
    destroy() { this.destroyed = true; }
}

class Menu {
    constructor() {
        this.items = [];
        this.handlers = new Map();
        this.isOpen = false;
        this.actor = new Actor();
        this.failCloseCount = 0;
    }

    addMenuItem(item) { this.items.push(item); }
    _getMenuItems() { return this.items; }
    removeAll() {
        for (const item of this.items) {
            if (item.menu) {
                item.menu.removeAll();
            }
            if (item.actor) {
                item.actor.destroy();
            }
        }
        this.items = [];
    }
    connect(signal, callback) {
        const id = nextSignalId++;
        this.handlers.set(id, { signal, callback });
        return id;
    }
    emitOpen(isOpen) {
        this.isOpen = isOpen;
        this.actor[isOpen ? "show" : "hide"]();
        for (const handler of this.handlers.values()) {
            if (handler.signal === "open-state-changed") {
                handler.callback(this, isOpen);
            }
        }
    }
    close() {
        if (this.failCloseCount > 0) {
            this.failCloseCount -= 1;
            throw new Error("injected close failure");
        }
        this.emitOpen(false);
    }
    destroy() { this.destroyed = true; }
}

class PopupMenuItem {
    constructor(label) {
        constructors += 1;
        this.label = { text: label };
        this.actor = new Actor();
        this.handlers = new Map();
        this.sensitive = true;
    }

    connect(signal, callback) {
        const id = nextSignalId++;
        this.handlers.set(id, { signal, callback });
        return id;
    }
    activate() {
        for (const handler of this.handlers.values()) {
            if (handler.signal === "activate") {
                handler.callback(this);
            }
        }
    }
    setSensitive(value) { this.sensitive = Boolean(value); }
    setActive(value) { this.active = Boolean(value); }
}

class PopupSubMenuMenuItem extends PopupMenuItem {
    constructor(label) {
        super(label);
        this.menu = new Menu();
    }
}

class PopupMenuSection extends Menu {
    constructor() {
        super();
        this.actor = new Actor();
    }
}

class FakeMenuManager {
    constructor(menu) {
        this.menus = menu ? [menu] : [];
        this.grabbed = false;
        this.removed = 0;
        this.destroyed = false;
        this.failRemoveCount = 0;
    }

    _ungrab() { this.grabbed = false; }
    destroy() { this.destroyed = true; }
    removeMenu(menu) {
        if (this.failRemoveCount > 0) {
            this.failRemoveCount -= 1;
            throw new Error("injected menu-manager removal failure");
        }
        if (!this.menus.includes(menu)) return;
        this.removed += 1;
        this.menus = this.menus.filter((entry) => entry !== menu);
        if (this.menus.length === 0) this.destroy();
    }
}

class FakeProcess {
    constructor(argv) {
        this.argv = argv;
        this.callback = null;
        this.cancellable = null;
        this.forceExitCount = 0;
        this.failForceExitCount = 0;
        pendingProcesses.push(this);
    }

    communicate_utf8_async(_stdin, cancellable, callback) {
        this.cancellable = cancellable;
        this.callback = callback;
    }
    communicate_utf8_finish(result) { return [true, result.stdout, result.stderr]; }
    get_exit_status() { return this.status; }
    force_exit() {
        this.forceExitCount += 1;
        if (this.failForceExitCount > 0) {
            this.failForceExitCount -= 1;
            throw new Error("injected force-exit failure");
        }
    }
    complete(status, stdout, stderr = "") {
        this.status = status;
        this.callback(this, { stdout, stderr });
    }
}

class FakeCancellable {
    constructor() {
        this.cancelCount = 0;
        this.cancelled = false;
    }

    cancel() {
        this.cancelCount += 1;
        this.cancelled = true;
    }
}

const context = {
    console,
    global: {
        userdatadir: "/tmp",
        stage: { get_key_focus: () => stageFocus },
    },
    imports: {
        gi: {
            Gio: {
                Subprocess: { newv: (argv) => new FakeProcess(argv) },
                SubprocessFlags: { STDOUT_PIPE: 1, STDERR_PIPE: 2, STDIN_PIPE: 4 },
                Cancellable: FakeCancellable,
                DBusExportedObject: { wrapJSObject: () => ({}) },
                DBus: { session: {} },
                BusNameOwnerFlags: { REPLACE: 1 },
            },
            GLib: {
                SOURCE_REMOVE: false,
                source_remove: (id) => { removedSources.push(id); },
                build_filenamev: (parts) => parts.join("/"),
                get_user_cache_dir: () => "/tmp/cache",
                get_user_data_dir: () => "/tmp/data",
                get_user_config_dir: () => "/tmp/config",
                FileTest: { EXISTS: 1, IS_EXECUTABLE: 2 },
                file_test: () => true,
            },
            St: {},
        },
        mainloop: {},
        ui: {
            applet: {
                TextIconApplet: class {},
                AllowedLayout: { BOTH: 3 },
            },
            main: {},
            popupMenu: { PopupMenuItem, PopupSubMenuMenuItem, PopupMenuSection },
            settings: {},
        },
        misc: { util: {} },
    },
};

vm.createContext(context);
const source = fs.readFileSync(APPLET_PATH, "utf8") + "\nglobalThis.ATCinnaAppletForTest = ATCinnaApplet;";
vm.runInContext(source, context, { filename: APPLET_PATH });
const ATCinnaApplet = context.ATCinnaAppletForTest;

function makeRendererApplet() {
    const applet = Object.create(ATCinnaApplet.prototype);
    applet._removed = false;
    applet.actor = new Actor();
    applet.menu = { actor: new Actor() };
    applet._resultsSection = new PopupMenuSection();
    applet._historySection = new PopupMenuSection();
    applet._favoritesSection = new PopupMenuSection();
    applet._resultSelectionItems = new Set();
    applet._resultItemsCache = [];
    applet._resultRows = [];
    applet._resultActionsInitialized = false;
    applet._queueListSection = new PopupMenuSection();
    applet._queueSelectionItems = new Set();
    applet._queueItemsCache = [];
    applet._queueRows = [];
    applet._queueEmptyItem = null;
    applet._filterProfilesListSection = new PopupMenuSection();
    applet._filterProfileRows = [];
    applet._filterProfileStatusItem = null;
    applet._historyRows = [];
    applet._historyHeadingItem = null;
    applet._historyEmptyItem = null;
    applet._bookmarkRows = [];
    applet._bookmarkHeadingItem = null;
    applet._bookmarkEmptyItem = null;
    applet._bookmarkClearItem = null;
    applet._infoSection = new PopupMenuSection();
    applet._infoRows = new Map();
    applet._infoHeaderItem = null;
    applet._infoEmptyItem = null;
    applet._downloadErrorSection = new PopupMenuSection();
    applet._downloadErrorRows = [];
    applet._downloadErrorHeadingItem = null;
    applet._downloadErrorEmptyItem = null;
    applet._downloadErrorClearItem = null;
    applet._downloadErrorDisableItem = null;
    applet.downloadDialogErrorShow = true;
    applet._clearHistoryAndFavorites = () => {};
    applet._setStatus = () => {};
    applet._playItem = (item) => { applet.played = item; };
    return applet;
}

function menuTreeItems(menu) {
    const items = [];
    for (const item of menu.items) {
        items.push(item);
        if (item.menu) {
            items.push(...menuTreeItems(item.menu));
        }
    }
    return items;
}

function testInfoAndErrorPools() {
    constructors = 0;
    const applet = makeRendererApplet();
    const fields = [
        ["Titel", "A title"],
        ["Sender", "A sender"],
        { label: "URL", value: "https://example.test/audio", clickable: true, action: () => {} },
    ];
    applet._renderInfoSection(fields);
    applet._renderDownloadErrors([{ title: "broken", error: "failure", url: "https://example.test/broken" }]);
    assert.equal(applet._downloadErrorRows[0].menu.items.length, 0, "download-error details stay lazy");
    const errorRow = applet._downloadErrorRows[0];
    errorRow.menu.emitOpen(true);
    const errorTree = menuTreeItems(errorRow.menu);
    const afterFirst = constructors;
    for (let index = 0; index < 1000; index += 1) {
        applet._renderInfoSection([
            ["Titel", `title-${index}`],
            ["Sender", `sender-${index}`],
            { label: "URL", value: `https://example.test/${index}`, clickable: true, action: () => {} },
        ]);
        applet._renderDownloadErrors([{ title: `broken-${index}`, error: `failure-${index}` }]);
    }
    assert.equal(constructors, afterFirst, "info and download-error pools do not grow across refreshes");
    assert.deepEqual(menuTreeItems(errorRow.menu), errorTree, "open download-error detail actors retain identity");
    assert.match(errorRow.menu.items[0].label.text, /broken-999/, "download-error details update in place");
}

function testBoundedSecondaryPools() {
    constructors = 0;
    const applet = makeRendererApplet();
    applet._applyFilterProfile = (profile) => { applet.appliedProfile = profile; };
    const profiles = Array.from({ length: 20 }, (_unused, index) => ({ name: `profile-${index}` }));
    applet._renderFilterProfiles(profiles);
    const profileConstructors = constructors;
    for (let index = 0; index < 1000; index += 1) {
        applet._renderFilterProfiles(profiles.map((profile) => ({ name: `${profile.name}-${index}` })));
    }
    assert.equal(constructors, profileConstructors, "filter-profile rows are reused");
    applet._filterProfileRows[0].activate();
    assert.equal(applet.appliedProfile.name, "profile-0-999", "profile action uses current row data");

    const entries = makeResults("secondary", 5);
    applet._renderHistory(entries);
    applet._renderBookmarks(entries);
    assert.equal(applet._historyRows[0].menu.items.length, 0, "history actions stay lazy");
    assert.equal(applet._bookmarkRows[0].menu.items.length, 0, "bookmark actions stay lazy");
    const historyRow = applet._historyRows[0];
    const bookmarkRow = applet._bookmarkRows[0];
    historyRow.menu.emitOpen(true);
    bookmarkRow.menu.emitOpen(true);
    const historyTree = menuTreeItems(historyRow.menu);
    const bookmarkTree = menuTreeItems(bookmarkRow.menu);
    const secondaryConstructors = constructors;
    for (let index = 0; index < 1000; index += 1) {
        const current = makeResults(`secondary-${index}`, 5);
        applet._renderHistory(current);
        applet._renderBookmarks(current);
    }
    assert.equal(constructors, secondaryConstructors, "history and bookmark parent rows are reused");
    assert.deepEqual(menuTreeItems(historyRow.menu), historyTree, "open history actions retain actor identity");
    assert.deepEqual(menuTreeItems(bookmarkRow.menu), bookmarkTree, "open bookmark actions retain actor identity");
    const historyPlay = historyRow.menu.items.find((item) => item.label.text === "Abspielen");
    historyPlay.activate();
    assert.equal(applet.played.url, "https://example.test/secondary-999/0", "history actions dereference current row data");
}

function testPersistentLazyQueuePool() {
    constructors = 0;
    const applet = makeRendererApplet();
    const queueResults = makeResults("queue", 20).map((item) => ({ ...item, status: "queued" }));
    applet._renderQueue(queueResults);

    assert.equal(applet._queueRows.length, 20, "queue uses one persistent parent row per visible entry");
    assert.equal(applet._queueRows[0].menu.items.length, 0, "closed queue rows stay lightweight");
    assert.ok(constructors <= 21, `closed queue render must stay lightweight, got ${constructors} objects`);

    const afterFirst = constructors;
    for (let index = 0; index < 1000; index += 1) {
        const entries = makeResults(`queue-${index}`, 20).map((item) => ({ ...item, status: "queued" }));
        applet._renderQueue(entries);
    }
    assert.equal(constructors, afterFirst, "queue refreshes reuse the parent-row pool");

    const current = makeResults("queue-current", 20).map((item) => ({ ...item, status: "queued" }));
    applet._renderQueue(current);
    const row = applet._queueRows[0];
    row.menu.emitOpen(true);
    const queueTree = menuTreeItems(row.menu);
    const beforeRefresh = constructors;
    const running = makeResults("queue-running", 20).map((item) => ({ ...item, status: "running" }));
    applet._renderQueue(running);
    assert.equal(constructors, beforeRefresh, "open queue refresh mutates the existing action tree");
    assert.deepEqual(menuTreeItems(row.menu), queueTree, "open queue action actors retain identity");
    const run = row.menu.items.find((item) => item.label.text === "Download starten");
    const edit = row.menu.items.find((item) => item.label.text === "Download läuft (nicht änderbar)");
    assert.equal(run.sensitive, false, "queue run sensitivity follows current status");
    assert.equal(edit.sensitive, false, "queue edit sensitivity follows current status");

    applet._renderQueue(current);
    const beforeToggle = constructors;
    let listReloads = 0;
    applet._runQueueList = () => { listReloads += 1; };
    const toggle = row.menu.items.find((item) => item.label.text === "Auswahl umschalten");
    assert.ok(toggle, "hydrated queue row exposes selection toggle");
    toggle.activate();
    assert.equal(listReloads, 0, "selection toggle updates the existing pool without another helper request");
    assert.equal(constructors, beforeToggle, "selection toggle does not rebuild queue actions");
    assert.ok(applet._queueSelectionItems.has(`url:${current[0].url}`), "selection targets current queue row data");
    applet._renderQueue(makeResults("queue-pruned", 1).map((item) => ({ ...item, status: "queued" })));
    assert.equal(applet._queueSelectionItems.size, 0, "queue refresh prunes selection keys no longer represented by the visible pool");
}

function makeResults(prefix, count) {
    return Array.from({ length: count }, (_unused, index) => ({
        url: `https://example.test/${prefix}/${index}`,
        website: `https://example.test/site/${prefix}/${index}`,
        title: `${prefix} title ${index}`,
        sender: `${prefix} sender`,
        genre: "genre",
        topic: "topic",
    }));
}

function testPersistentLazyResultPool() {
    constructors = 0;
    const applet = makeRendererApplet();
    const first = makeResults("first", 100);
    applet._renderResults(first, false);

    assert.equal(applet._resultRows.length, 100, "one lightweight parent row per visible result");
    assert.equal(applet._resultRows[0].menu.items.length, 0, "deep result actions stay lazy while closed");
    assert.ok(constructors <= 125, `initial closed render must stay lightweight, got ${constructors} objects`);

    const afterFirst = constructors;
    for (let index = 0; index < 1000; index += 1) {
        applet._renderResults(makeResults(`render-${index}`, 100), false);
    }
    assert.equal(constructors, afterFirst, "repeated result renders reuse batch actions and parent rows");

    const row = applet._resultRows[0];
    row.menu.emitOpen(true);
    assert.ok(row.menu.items.length > 0, "opening one result hydrates only that result's actions");
    assert.equal(applet._resultRows[1].menu.items.length, 0, "neighboring result remains unhydrated");

    const resultTree = menuTreeItems(row.menu);
    const beforeOpenRefresh = constructors;
    const current = makeResults("current", 100);
    current[0].website = "";
    applet._renderResults(current, false);
    assert.equal(constructors, beforeOpenRefresh, "open result refresh mutates the existing action tree");
    assert.deepEqual(menuTreeItems(row.menu), resultTree, "open result action actors retain identity");
    const website = row.menu.items.find((item) => item.label.text === "Webseite");
    assert.equal(website.actor.visible, false, "website action hides when current row data has no website");
    const play = row.menu.items.find((item) => item.label.text === "Abspielen");
    assert.ok(play, "hydrated row exposes play action");
    play.activate();
    assert.equal(applet.played.url, current[0].url, "reused row actions target current row data");
    applet._applyFilterSettings = (...args) => { applet.filterArgs = args; };
    const filterMenu = row.menu.items.find((item) => item.label.text === "Filter");
    filterMenu.menu.items.find((item) => item.label.text === "nach Sender filtern").activate();
    assert.equal(applet.filterArgs[1], current[0].sender, "reused filter action dereferences current row data");
    applet._copyToClipboard = (value) => { applet.copied = value; };
    row.menu.items.find((item) => item.label.text === "Titel in die Zwischenablage kopieren").activate();
    assert.equal(applet.copied, current[0].title, "reused copy action dereferences current row data");

    const currentData = row._atcinnaData;
    row.setActive(true);
    row.menu.failCloseCount = 1;
    stageFocus = row.menu.actor;
    applet._renderResults([], false);
    assert.equal(row.actor.visible, true, "failed submenu close keeps the pooled row visible");
    assert.equal(row._atcinnaData, currentData, "failed submenu close preserves current row data");
    assert.equal(row.menu.isOpen, true, "failed submenu close is not reported as closed");

    applet._renderResults([], false);
    assert.equal(row.menu.isOpen, false, "hidden pooled row closes its submenu");
    assert.equal(row.menu.actor.visible, false, "hidden pooled row hides its detached submenu actor");
    assert.equal(row.actor.visible, false, "successfully closed pooled row becomes hidden");
    assert.equal(row._atcinnaData, null, "successfully hidden pooled row releases current data");
    assert.equal(stageFocus, applet.menu.actor, "focus leaves a hidden pooled submenu");
}

function testHelperGenerationsAndTeardown() {
    pendingProcesses.length = 0;
    removedSources.length = 0;
    const applet = Object.create(ATCinnaApplet.prototype);
    applet._removed = false;
    applet._helperPath = "/helper";
    applet._helperProcesses = new Set();
    applet._channelProcesses = new Map();
    applet._channelGenerations = new Map();

    const delivered = [];
    applet._runHelper(["search", "--query=old"], () => delivered.push("old"), { channel: "search", replace: true });
    const oldProcess = pendingProcesses[0];
    oldProcess.failForceExitCount = 1;
    applet._runHelper(["search", "--query=new"], () => delivered.push("new"), { channel: "search", replace: true });
    assert.ok(oldProcess.cancellable instanceof FakeCancellable, "helper async communication owns a cancellable");
    assert.equal(oldProcess.cancellable.cancelCount, 1, "replacement cancels the prior async operation");
    assert.equal(oldProcess.forceExitCount, 1, "new search attempts to stop the prior search process");
    assert.ok(Array.from(applet._helperProcesses).some((operation) => operation.process === oldProcess), "failed force-exit remains tracked until async finalization");
    pendingProcesses[1].complete(0, "{}");
    pendingProcesses[0].complete(0, "{}");
    assert.deepEqual(delivered, ["new"], "stale search completion is ignored");
    assert.equal(applet._helperProcesses.size, 0, "completed helper operations release ownership");

    applet._queueEditDialogPath = "/queue-dialog";
    applet._blacklistDialogPath = "/blacklist-dialog";
    applet.downloadFileNameTemplate = "";
    applet._setStatus = () => {};
    applet._runQueueEditDialog({ url: "https://example.test/dialog", title: "dialog" });
    const dialogProcess = pendingProcesses[2];
    assert.ok(Array.from(applet._helperProcesses).some((operation) => operation.process === dialogProcess), "queue dialog subprocess is tracked as an owned operation");
    applet._launchBlacklistDialog();
    const blacklistProcess = pendingProcesses[3];
    assert.ok(blacklistProcess, "blacklist dialog uses the owned subprocess path");
    assert.ok(Array.from(applet._helperProcesses).some((operation) => operation.process === blacklistProcess), "blacklist dialog is tracked as an owned operation");

    applet._runHelper(["active-a"], () => {});
    applet._runHelper(["active-b"], () => {});
    const activeA = pendingProcesses[4];
    const activeB = pendingProcesses[5];
    applet._refreshTimer = 11;
    applet._searchDebounceTimer = 12;
    applet._dbusImpl = null;
    applet._dbusOwnerId = 0;
    applet.settings = { finalizeCount: 0, finalize() { this.finalizeCount += 1; } };
    const settings = applet.settings;
    applet.menu = new Menu();
    applet.menu.emitOpen(true);
    applet.menuManager = new FakeMenuManager(applet.menu);
    applet.menuManager.grabbed = true;
    applet.menuManager.failRemoveCount = 1;
    const manager = applet.menuManager;
    const menu = applet.menu;
    applet._applet_context_menu = new Menu();
    applet._applet_context_menu.emitOpen(true);
    applet._menuManager = new FakeMenuManager(applet._applet_context_menu);
    applet._menuManager.grabbed = true;
    const contextMenu = applet._applet_context_menu;
    const contextManager = applet._menuManager;

    applet.on_applet_removed_from_panel();
    assert.equal(applet.menu, menu, "failed menu-manager removal keeps the custom menu reachable");
    assert.equal(applet.menuManager, manager, "failed menu-manager removal keeps the custom manager reachable");
    assert.equal(manager.grabbed, false, "first teardown attempt releases the custom modal grab");
    assert.equal(contextManager.grabbed, false, "teardown releases the inherited context-menu grab");
    assert.equal(contextMenu.destroyed, true, "teardown destroys the inherited context menu");
    assert.equal(applet._applet_context_menu, null, "successful inherited-menu cleanup clears its reference");
    assert.equal(applet._menuManager, null, "successful inherited-manager cleanup clears its reference");
    applet.on_applet_removed_from_panel();
    assert.equal(activeA.forceExitCount, 1, "teardown stops each helper exactly once");
    assert.equal(activeB.forceExitCount, 1, "teardown stops every helper");
    assert.equal(dialogProcess.forceExitCount, 1, "teardown stops the queue dialog helper");
    assert.equal(blacklistProcess.forceExitCount, 1, "teardown stops tracked detached dialogs");
    assert.equal(activeA.cancellable.cancelCount, 1, "teardown cancels helper communication");
    assert.deepEqual(removedSources, [11, 12], "teardown removes both timers exactly once");
    assert.equal(settings.finalizeCount, 1, "settings finalize is idempotent");
    assert.equal(manager.removed, 1, "menu manager releases the applet menu");
    assert.equal(manager.destroyed, true, "menu manager is destroyed after its retry succeeds");
    assert.equal(menu.destroyed, true, "custom applet menu is destroyed after its retry succeeds");
    assert.equal(applet.menu, null, "menu reference is released");

    const countBeforeRemovedDialog = pendingProcesses.length;
    applet._runQueueEditDialog({ url: "https://example.test/after-removal", title: "late" });
    assert.equal(pendingProcesses.length, countBeforeRemovedDialog, "queue dialog cannot start after applet removal");
    assert.doesNotThrow(() => applet.destroy(), "destroy wrapper tolerates Cinnamon bases without destroy()");

    for (const process of [dialogProcess, blacklistProcess, activeA, activeB]) {
        process.complete(1, "", "cancelled");
    }
    assert.equal(applet._helperProcesses.size, 0, "cancelled operations remain tracked only until callbacks finalize");
}

testPersistentLazyResultPool();
testPersistentLazyQueuePool();
testBoundedSecondaryPools();
testInfoAndErrorPools();
testHelperGenerationsAndTeardown();
console.log("ATCinna runtime stability tests passed");
