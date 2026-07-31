const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const St = imports.gi.St;
const Mainloop = imports.mainloop;
const Applet = imports.ui.applet;
const Main = imports.ui.main;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Util = imports.misc.util;

const CMD_SUCCESS = 0;
const UUID = "atcinna@H234598";
const DBUS_SERVICE_NAME = "org.Cinnamon.Applets.ATCinna";
const DBUS_OBJECT_PATH = "/org/Cinnamon/Applets/ATCinna";
const DBUS_INTERFACE_NAME = "org.Cinnamon.Applets.ATCinna";
const HELPER_OUTPUT_LIMIT = 4 * 1024 * 1024;
const DBUS_INTERFACE_XML = `<node>
  <interface name="${DBUS_INTERFACE_NAME}">
    <method name="Ping">
      <arg type="s" direction="out" name="response"/>
    </method>
    <method name="GetStatus">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="ApplyFilterProfile">
      <arg type="s" direction="in" name="profile_json"/>
      <arg type="s" direction="out" name="json"/>
    </method>
  </interface>
</node>`;

class ATCinnaApplet extends Applet.TextIconApplet {
    constructor(metadata, orientation, panelHeight, instanceId) {
        super(orientation, panelHeight, instanceId);

        this.metadata = metadata || {};
        this.instanceId = instanceId;
        const appletPath = this.metadata.path || GLib.build_filenamev([global.userdatadir, "applets", UUID]);
        this._helperPath = GLib.build_filenamev([appletPath, "scripts", "atcinna-catalog"]);
        this._removed = false;
        this._cleanupComplete = false;
        this._menuCleanupState = {};
        this._helperProcesses = new Set();
        this._channelProcesses = new Map();
        this._channelGenerations = new Map();
        this._refreshTimer = 0;
        this._searchDebounceTimer = 0;
        this._searchEntry = null;
        this._activeSearchQuery = "";
        this._isSyncingSearchQueryFromSettings = false;
        this._isSyncingFilterSettingsFromSettings = false;
        this._searchDialogPath = GLib.build_filenamev([appletPath, "scripts", "atcinna-search-dialog"]);
        this._queueEditDialogPath = GLib.build_filenamev([appletPath, "scripts", "atcinna-queue-edit-dialog"]);
        this._blacklistDialogPath = GLib.build_filenamev([appletPath, "scripts", "atcinna-blacklist-dialog"]);
        this._filterProfilesDialogPath = GLib.build_filenamev([appletPath, "scripts", "atcinna-filter-profiles-dialog"]);
        this._cacheDirPath = GLib.build_filenamev([GLib.get_user_cache_dir(), UUID]);
        this._dataDirPath = GLib.build_filenamev([GLib.get_user_data_dir(), UUID]);
        this._audioListPath = GLib.build_filenamev([this._cacheDirPath, "audios.xz"]);
        this._catalogDbPath = GLib.build_filenamev([this._cacheDirPath, "catalog.sqlite"]);
        this._settingsFilePath = GLib.build_filenamev([GLib.get_user_config_dir(), "cinnamon", "spices", UUID, UUID + ".json"]);
        this._historySection = null;
        this._favoritesSection = null;
        this._filterSection = null;
        this._filterProfilesMenu = null;
        this._filterProfilesListSection = null;
        this._filterProfileRows = [];
        this._filterProfileStatusItem = null;
        this._currentFilterProfileName = "";
        this._historyRows = [];
        this._historyHeadingItem = null;
        this._historyEmptyItem = null;
        this._bookmarkRows = [];
        this._bookmarkHeadingItem = null;
        this._bookmarkEmptyItem = null;
        this._bookmarkClearItem = null;
        this._resultSelectionItems = new Set();
        this._resultItemsCache = [];
        this._resultRows = [];
        this._resultStaticItems = [];
        this._resultActionsInitialized = false;
        this._resultEmptyItem = null;
        this._resultActionSelectAll = null;
        this._resultActionInvertSelection = null;
        this._resultActionResetSelection = null;
        this._resultActionPlaySelected = null;
        this._resultActionSaveSelected = null;
        this._resultActionPlayFirstSelected = null;
        this._resultActionSaveFirstSelected = null;
        this._resultActionShowInfoFirstSelected = null;
        this._resultActionCopyAudioUrlFirstSelected = null;
        this._resultActionCopyTopicFirstSelected = null;
        this._resultActionCopyTitleFirstSelected = null;
        this._resultActionBlacklistFilmFirstSelected = null;
        this._resultActionBlacklistTopicFirstSelected = null;
        this._queueSection = null;
        this._queueListSection = null;
        this._downloadErrorSection = null;
        this._queueSelectionItems = new Set();
        this._queueItemsCache = [];
        this._queueRows = [];
        this._queueEmptyItem = null;
        this._downloadErrorItemsCache = [];
        this._downloadErrorRows = [];
        this._downloadErrorHeadingItem = null;
        this._downloadErrorEmptyItem = null;
        this._downloadErrorClearItem = null;
        this._downloadErrorDisableItem = null;
        this._queueActionSelectAll = null;
        this._queueActionInvertSelection = null;
        this._queueActionResetSelection = null;
        this._queueActionRunSelected = null;
        this._queueActionPlaySelected = null;
        this._queueActionPlayStoredSelected = null;
        this._queueActionEditSelected = null;
        this._queueActionCopySelected = null;
        this._queueActionCopyGenreSelected = null;
        this._queueActionCopyTopicSelected = null;
        this._queueActionCopyTitleSelected = null;
        this._queueActionShowInfoSelected = null;
        this._queueActionPreferSelected = null;
        this._queueActionPutBackSelected = null;
        this._queueActionCancelSelected = null;
        this._queueActionRemoveSelected = null;
        this._infoSection = null;
        this._infoRows = new Map();
        this._infoHeaderItem = null;
        this._infoEmptyItem = null;
        this._filterSummaryItem = null;
        this._clearFiltersItem = null;
        this._bookmarkFilterToggleItem = null;
        this._filterVisibilityItem = null;
        this._infoVisibilityItem = null;
        this._darkThemeItem = null;
        this._colorModeItem = null;
        this.systemDarkTheme = false;
        this.systemColorTheme1 = false;
        this._bookmarkFilterSnapshot = null;
        this._dbusImpl = null;
        this._dbusOwnerId = 0;
        this._dbusPath = DBUS_OBJECT_PATH;
        this._registerDbusInterface();

        this.setAllowedLayout(Applet.AllowedLayout.BOTH);
        this.set_applet_icon_symbolic_name("audio-x-generic-symbolic");
        this.set_applet_label("ATCinna");
        this.set_applet_tooltip("ATCinna");

        this.settings = new Settings.AppletSettings(this, UUID, instanceId);
        this.settings.bind("search-query", "searchQuery", this._onSearchSettingsChanged.bind(this));
        this.settings.bind("sender-filter", "senderFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("genre-filter", "genreFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("topic-filter", "topicFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("title-filter", "titleFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("theme-title-filter", "themeTitleFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("somewhere-filter", "somewhereFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("max-days-filter", "maxDaysFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("min-duration-filter", "minDurationFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("max-duration-filter", "maxDurationFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("only-new-filter", "onlyNewFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("only-bookmarks-filter", "onlyBookmarksFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("hide-history-filter", "hideHistoryFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("podcast-filter", "podcastFilter", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("blacklist-mode", "blacklistMode", this._onFilterSettingsChanged.bind(this));
        this.settings.bind("max-hits", "maxHits", this._onMaxHitsChanged.bind(this));
        this.settings.bind("show-filter-section", "showFilterSection", this._onSectionVisibilityChanged.bind(this));
        this.settings.bind("show-info-section", "showInfoSection", this._onSectionVisibilityChanged.bind(this));
        this.settings.bind("system-dark-theme", "systemDarkTheme", this._onDarkThemeChanged.bind(this));
        this.settings.bind("system-color-theme-1", "systemColorTheme1", this._onColorThemeChanged.bind(this));
        this.settings.bind("download-folder", "downloadFolder", null);
        this.settings.bind("download-file-name-template", "downloadFileNameTemplate", null);
        this.settings.bind("download-info-file", "downloadInfoFile", null);
        this.settings.bind("download-show-notification", "downloadShowNotification", null);
        this.settings.bind("download-dialog-error-show", "downloadDialogErrorShow", null);
        this.settings.bind("refresh-mirror", "refreshMirror", null);
        this._activeSearchQuery = this.searchQuery || "";

        this.menuManager = new PopupMenu.PopupMenuManager(this);
        this.menu = new Applet.AppletPopupMenu(this, orientation);
        this.menuManager.addMenu(this.menu);

        this._statusItem = new PopupMenu.PopupMenuItem("initialisiere...");
        this._statusItem.actor.reactive = false;
        this.menu.addMenuItem(this._statusItem);

        this._searchEntry = new St.Entry({
            name: "atcinna-search-entry",
            style_class: "atcinna-search-entry",
            text: this.searchQuery || "",
            hint_text: "Suche ...",
            can_focus: true,
            track_hover: true,
            x_expand: true
        });
        const searchRow = new St.BoxLayout({
            style_class: "atcinna-search-row",
            vertical: false,
            x_expand: true
        });
        searchRow.add_actor(this._searchEntry);
        this._searchEntry.clutter_text.connect("text-changed", () => {
            this._onSearchInputChanged();
        });
        this._searchEntry.clutter_text.connect("activate", () => {
            this._runSearchNow();
        });
        this.menu.addActor(searchRow);

        this._filterSection = new PopupMenu.PopupMenuSection();
        this._filterSummaryItem = new PopupMenu.PopupMenuItem("Filter: keine");
        this._filterSummaryItem.actor.reactive = false;
        this._filterSummaryItem.actor.add_style_class_name("atcinna-filter-summary");
        this._filterSection.addMenuItem(this._filterSummaryItem);

        this._clearFiltersItem = new PopupMenu.PopupMenuItem("Filter löschen");
        this._clearFiltersItem.connect("activate", () => {
            this._clearFilters();
        });
        this._filterSection.addMenuItem(this._clearFiltersItem);

        this._bookmarkFilterToggleItem = new PopupMenu.PopupMenuItem("Bookmarks anzeigen");
        this._bookmarkFilterToggleItem.connect("activate", () => {
            this._toggleBookmarksFilter();
        });
        this._filterSection.addMenuItem(this._bookmarkFilterToggleItem);

        this._filterProfilesMenu = new PopupMenu.PopupSubMenuMenuItem("Filterprofile");
        this._saveFilterProfileItem = new PopupMenu.PopupMenuItem("Filtereinstellungen in neuem Filterprofil speichern");
        this._saveFilterProfileItem.connect("activate", () => {
            this._saveCurrentFilterProfile();
        });
        this._filterProfilesMenu.menu.addMenuItem(this._saveFilterProfileItem);
        this._reloadFilterProfileItem = new PopupMenu.PopupMenuItem("Aktuelles Filterprofil wieder laden");
        this._reloadFilterProfileItem.connect("activate", () => {
            this._reloadCurrentFilterProfile();
        });
        this._filterProfilesMenu.menu.addMenuItem(this._reloadFilterProfileItem);
        this._saveActiveFilterProfileItem = new PopupMenu.PopupMenuItem("Filtereinstellungen in aktuellem Filterprofil speichern");
        this._saveActiveFilterProfileItem.connect("activate", () => {
            this._saveActiveFilterProfile();
        });
        this._filterProfilesMenu.menu.addMenuItem(this._saveActiveFilterProfileItem);
        this._renameCurrentFilterProfileItem = new PopupMenu.PopupMenuItem("Aktuelles Filterprofil umbenennen");
        this._renameCurrentFilterProfileItem.connect("activate", () => {
            this._renameCurrentFilterProfile();
        });
        this._filterProfilesMenu.menu.addMenuItem(this._renameCurrentFilterProfileItem);
        this._removeCurrentFilterProfileItem = new PopupMenu.PopupMenuItem("Aktuelles Filterprofil löschen");
        this._removeCurrentFilterProfileItem.connect("activate", () => {
            this._removeCurrentFilterProfile();
        });
        this._filterProfilesMenu.menu.addMenuItem(this._removeCurrentFilterProfileItem);
        this._refreshFilterProfilesItem = new PopupMenu.PopupMenuItem("Profile neu laden");
        this._refreshFilterProfilesItem.connect("activate", () => {
            this._refreshFilterProfilesMenu();
        });
        this._filterProfilesMenu.menu.addMenuItem(this._refreshFilterProfilesItem);
        this._sortFilterProfilesItem = new PopupMenu.PopupMenuItem("Filterprofile sortieren");
        this._sortFilterProfilesItem.connect("activate", () => {
            this._sortFilterProfiles();
        });
        this._filterProfilesMenu.menu.addMenuItem(this._sortFilterProfilesItem);
        this._resetFilterProfilesItem = new PopupMenu.PopupMenuItem("Alle Filterprofile wieder herstellen");
        this._resetFilterProfilesItem.connect("activate", () => {
            this._resetFilterProfiles();
        });
        this._filterProfilesMenu.menu.addMenuItem(this._resetFilterProfilesItem);
        this._clearFilterProfilesItem = new PopupMenu.PopupMenuItem("Alle Filterprofile löschen");
        this._clearFilterProfilesItem.connect("activate", () => {
            this._clearFilterProfiles();
        });
        this._filterProfilesMenu.menu.addMenuItem(this._clearFilterProfilesItem);
        this._manageFilterProfilesItem = new PopupMenu.PopupMenuItem("Filterprofile in eigenem Fenster anzeigen");
        this._manageFilterProfilesItem.connect("activate", () => {
            this._launchFilterProfilesDialog();
        });
        this._filterProfilesMenu.menu.addMenuItem(this._manageFilterProfilesItem);
        this._filterProfilesListSection = new PopupMenu.PopupMenuSection();
        this._filterProfilesMenu.menu.addMenuItem(this._filterProfilesListSection);
        this._filterSection.addMenuItem(this._filterProfilesMenu);
        this.menu.addMenuItem(this._filterSection);

        this._bookmarksMenu = new PopupMenu.PopupSubMenuMenuItem("Bookmarks");
        this._bookmarksAddSelectedItem = new PopupMenu.PopupMenuItem("Neue Bookmarks anlegen");
        this._bookmarksAddSelectedItem.connect("activate", () => {
            this._runResultBookmarkSelected();
        });
        this._bookmarksAddSelectedItem.setSensitive(false);
        this._bookmarksMenu.menu.addMenuItem(this._bookmarksAddSelectedItem);

        this._bookmarksRemoveSelectedItem = new PopupMenu.PopupMenuItem("Bookmarks löschen");
        this._bookmarksRemoveSelectedItem.connect("activate", () => {
            this._runResultRemoveBookmarksSelected();
        });
        this._bookmarksRemoveSelectedItem.setSensitive(false);
        this._bookmarksMenu.menu.addMenuItem(this._bookmarksRemoveSelectedItem);

        this._bookmarksClearItem = new PopupMenu.PopupMenuItem("Alle angelegten Bookmarks löschen");
        this._bookmarksClearItem.connect("activate", () => {
            this._runBookmarkClear();
        });
        this._bookmarksMenu.menu.addMenuItem(this._bookmarksClearItem);
        this.menu.addMenuItem(this._bookmarksMenu);

        this._openSearchDialogItem = new PopupMenu.PopupMenuItem("Suche öffnen");
        this._openSearchDialogItem.connect("activate", () => {
            this._launchSearchDialog();
        });
        this.menu.addMenuItem(this._openSearchDialogItem);

        this._openSettingsItem = new PopupMenu.PopupMenuItem("Einstellungen");
        this._openSettingsItem.connect("activate", () => {
            this._openAppletSettings();
        });
        this.menu.addMenuItem(this._openSettingsItem);

        this._darkThemeItem = new PopupMenu.PopupSwitchMenuItem("Dunkle Oberfläche", false);
        this._darkThemeItem.connect("toggled", (_item, state) => {
            const nextValue = this._boolSetting(state, false);
            if (this.settings) {
                this.settings.setValue("system-dark-theme", nextValue);
            }
            this._applyDarkTheme();
        });
        this.menu.addMenuItem(this._darkThemeItem);

        this._colorModeItem = new PopupMenu.PopupSwitchMenuItem("Farb-Modus-1", false);
        this._colorModeItem.connect("toggled", (_item, state) => {
            const nextValue = this._boolSetting(state, false);
            if (this.settings) {
                this.settings.setValue("system-color-theme-1", nextValue);
            }
            this._applyColorTheme();
        });
        this.menu.addMenuItem(this._colorModeItem);

        this._filterVisibilityItem = new PopupMenu.PopupMenuItem("Filter ein-/ausblenden");
        this._filterVisibilityItem.connect("activate", () => {
            this._toggleFilterSectionVisibility();
        });
        this.menu.addMenuItem(this._filterVisibilityItem);

        this._infoVisibilityItem = new PopupMenu.PopupMenuItem("Infos ein-/ausblenden");
        this._infoVisibilityItem.connect("activate", () => {
            this._toggleInfoSectionVisibility();
        });
        this.menu.addMenuItem(this._infoVisibilityItem);

        this._helpMenu = new PopupMenu.PopupSubMenuMenuItem("Hilfe");

        this._helpDialogItem = new PopupMenu.PopupMenuItem("Hilfedialog");
        this._helpDialogItem.connect("activate", () => {
            this._showHelpDialog();
        });
        this._helpMenu.menu.addMenuItem(this._helpDialogItem);

        this._helpWebItem = new PopupMenu.PopupMenuItem("Anleitung im Web");
        this._helpWebItem.connect("activate", () => {
            this._openWebHelp();
        });
        this._helpMenu.menu.addMenuItem(this._helpWebItem);

        this._helpBlacklistItem = new PopupMenu.PopupMenuItem("Blacklist verwalten");
        this._helpBlacklistItem.connect("activate", () => {
            this._launchBlacklistDialog();
        });
        this._helpMenu.menu.addMenuItem(this._helpBlacklistItem);

        this._helpResetItem = new PopupMenu.PopupMenuItem("Alle Programmeinstellungen zurücksetzen");
        this._helpResetItem.connect("activate", () => {
            this._resetAppletSettings();
        });
        this._helpMenu.menu.addMenuItem(this._helpResetItem);

        this._helpUpdateItem = new PopupMenu.PopupMenuItem("Gibt's ein Update?");
        this._helpUpdateItem.connect("activate", () => {
            this._showUpdateInfo();
        });
        this._helpMenu.menu.addMenuItem(this._helpUpdateItem);

        this._helpAboutItem = new PopupMenu.PopupMenuItem("Über dieses Programm");
        this._helpAboutItem.connect("activate", () => {
            this._showAboutProgram();
        });
        this._helpMenu.menu.addMenuItem(this._helpAboutItem);

        this.menu.addMenuItem(this._helpMenu);

        this._refreshItem = new PopupMenu.PopupMenuItem("Jetzt aktualisieren");
        this._refreshItem.connect("activate", () => this._runRefresh());
        this.menu.addMenuItem(this._refreshItem);

        this._resultsSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._resultsSection);

        this._historySection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._historySection);

        this._infoSection = new PopupMenu.PopupMenuSection();
        this._renderInfoSection();
        this.menu.addMenuItem(this._infoSection);

        this._favoritesSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._favoritesSection);

        this._queueSection = new PopupMenu.PopupMenuSection();
        this._queueListSection = new PopupMenu.PopupMenuSection();
        this._downloadErrorSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._queueSection);
        this.menu.addMenuItem(this._queueListSection);
        this.menu.addMenuItem(this._downloadErrorSection);

        this._applySectionVisibility();
        this._applyDarkTheme();
        this._applyColorTheme();
        this._setupQueueActions();

        this._refreshFilterSummary();
        this._refreshFilterProfilesMenu();

        this._refreshTimer = Mainloop.timeout_add_seconds(1, () => {
            this._refreshTimer = 0;
            this._runSearch();
            return GLib.SOURCE_REMOVE;
        });

        this._runQueueList();
    }

    _registerDbusInterface() {
        this._dbusImpl = Gio.DBusExportedObject.wrapJSObject(DBUS_INTERFACE_XML, this);
        this._dbusImpl.export(Gio.DBus.session, this._dbusPath);
        this._dbusOwnerId = Gio.DBus.session.own_name(DBUS_SERVICE_NAME, Gio.BusNameOwnerFlags.REPLACE, null, null);
    }

    _unregisterDbusInterface() {
        if (this._dbusImpl) {
            try {
                this._dbusImpl.unexport();
            } catch (error) {
                // Ignore best-effort cleanup errors to avoid disrupting panel teardown.
            }
            this._dbusImpl = null;
        }
        if (this._dbusOwnerId > 0) {
            try {
                Gio.DBus.session.unown_name(this._dbusOwnerId);
            } catch (error) {
                // Ignore best-effort cleanup errors to avoid teardown noise.
            }
            this._dbusOwnerId = 0;
        }
    }

    Ping() {
        return "pong";
    }

    GetStatus() {
        return JSON.stringify(this._buildDbusStatus());
    }

    ApplyFilterProfile(profileJson) {
        try {
            const profile = JSON.parse(profileJson || "{}");
            this._applyFilterProfile(profile);
            return JSON.stringify({ status: "ok" });
        } catch (error) {
            return JSON.stringify({ status: "error", message: `${error.message || error}` });
        }
    }

    _buildDbusStatus() {
        const hasHelper = GLib.file_test(this._helperPath, GLib.FileTest.EXISTS | GLib.FileTest.IS_EXECUTABLE);
        const maxHits = Number(this.maxHits) || 0;
        return {
            status: "ok",
            uuid: UUID,
            instanceId: `${this.instanceId || ""}`,
            version: this.metadata && this.metadata.version ? this.metadata.version : "",
            activeSearchQuery: this._activeSearchQuery || "",
            senderFilter: this._toTrimmed(this.senderFilter),
            genreFilter: this._toTrimmed(this.genreFilter),
            topicFilter: this._toTrimmed(this.topicFilter),
            titleFilter: this._toTrimmed(this.titleFilter),
            themeTitleFilter: this._toTrimmed(this.themeTitleFilter),
            somewhereFilter: this._toTrimmed(this.somewhereFilter),
            maxDaysFilter: this._boundedInt(this.maxDaysFilter, 0, 0, 50),
            minDurationFilter: this._boundedInt(this.minDurationFilter, 0, 0, 150),
            maxDurationFilter: this._boundedInt(this.maxDurationFilter, 150, 0, 150),
            onlyNewFilter: Boolean(this.onlyNewFilter),
            onlyBookmarksFilter: Boolean(this.onlyBookmarksFilter),
            hideHistoryFilter: Boolean(this.hideHistoryFilter),
            podcastFilter: this._getPodcastMode(),
            blacklistMode: this._getBlacklistMode(),
            maxHits: maxHits,
            hasHelper: hasHelper,
            dbusPath: this._dbusPath
        };
    }

    _cancelOwnedOperation(operation) {
        if (!operation || operation.finalized) {
            return true;
        }
        let success = true;
        if (operation.cancellable && !operation.cancelRequested) {
            try {
                operation.cancellable.cancel();
                operation.cancelRequested = true;
            } catch (error) {
                this._logCleanupError(error);
                success = false;
            }
        }
        if (operation.process && !operation.exitRequested) {
            try {
                operation.process.force_exit();
                operation.exitRequested = true;
            } catch (error) {
                this._logCleanupError(error);
                success = false;
            }
        }
        return success;
    }

    _finalizeOwnedOperation(operation) {
        if (!operation || operation.finalized) {
            return;
        }
        operation.finalized = true;
        this._helperProcesses.delete(operation);
        if (operation.channel && this._channelProcesses.get(operation.channel) === operation) {
            this._channelProcesses.delete(operation.channel);
        }
        if (this._removed && this._helperProcesses.size === 0) {
            this._channelProcesses.clear();
            this._channelGenerations.clear();
        }
    }

    _runOwnedProcess(argv, flags, cb, options = {}) {
        if (this._removed) {
            return null;
        }

        const channel = options.channel || "";
        let generation = 0;
        if (channel) {
            generation = (this._channelGenerations.get(channel) || 0) + 1;
            this._channelGenerations.set(channel, generation);
            if (options.replace === true) {
                const previous = this._channelProcesses.get(channel);
                if (previous) {
                    this._cancelOwnedOperation(previous);
                }
            }
        }

        const operation = {
            process: null,
            cancellable: new Gio.Cancellable(),
            channel,
            generation,
            cancelRequested: false,
            exitRequested: false,
            finalized: false
        };
        let proc;
        try {
            proc = Gio.Subprocess.newv(argv, flags);
        } catch (error) {
            if (!this._removed && (!channel || this._channelGenerations.get(channel) === generation)) {
                cb(-1, "", `${error}`);
            }
            return null;
        }

        operation.process = proc;
        this._helperProcesses.add(operation);
        if (channel) {
            this._channelProcesses.set(channel, operation);
        }

        try {
            proc.communicate_utf8_async(null, operation.cancellable, (source, res) => {
                let status = -1;
                let stdout = "";
                let stderr = "";
                let finishError = null;
                try {
                    const [, payloadOut, payloadErr] = source.communicate_utf8_finish(res);
                    status = source.get_exit_status();
                    stdout = (payloadOut || "").slice(0, HELPER_OUTPUT_LIMIT);
                    stderr = (payloadErr || "").slice(0, HELPER_OUTPUT_LIMIT);
                } catch (error) {
                    finishError = error;
                    stderr = `${error}`.slice(0, HELPER_OUTPUT_LIMIT);
                } finally {
                    this._finalizeOwnedOperation(operation);
                }
                if (this._removed || (channel && this._channelGenerations.get(channel) !== generation)) {
                    return;
                }
                if (finishError) {
                    cb(-1, "", stderr);
                    return;
                }
                cb(status, stdout, stderr);
            });
        } catch (error) {
            this._finalizeOwnedOperation(operation);
            if (!this._removed && (!channel || this._channelGenerations.get(channel) === generation)) {
                cb(-1, "", `${error}`);
            }
            return null;
        }
        return operation;
    }

    _runHelper(args, cb, options = {}) {
        const argv = [this._helperPath, ...args];
        return this._runOwnedProcess(
            argv,
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            cb,
            options
        );
    }

    _setStatus(message) {
        this._statusItem.label.text = message;
    }

    _notifyDownloadResult(title, status, details = "") {
        if (!this.downloadShowNotification) {
            return;
        }
        if (status !== "finished" && status !== "error") {
            return;
        }
        const safeTitle = title || "Download";
        const detailText = `${safeTitle}: ${details || (status === "error" ? "unbekannter Fehler" : "erfolgreich abgeschlossen")}`;
        this._showDownloadNotification(detailText);
    }

    _notifyDownloadRunAllSummary(finishedCount, errorCount) {
        if (!this.downloadShowNotification) {
            return;
        }
        this._showDownloadNotification(`Download-Warteschlange abgeschlossen: erledigt ${finishedCount}, Fehler ${errorCount}`);
    }

    _showDownloadNotification(details) {
        if (!Main || typeof Main.notify !== "function") {
            return;
        }
        try {
            Main.notify("Download beendet", details);
        } catch (error) {
            // Notifications are best-effort; download state must stay authoritative.
        }
    }

    _runRefresh() {
        this._setStatus("aktualisiere Katalog ...");
        this._runHelper([
            "refresh",
            `--mirror=${this.refreshMirror || ""}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`refresh fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }

            let payload = {};
            try {
                payload = JSON.parse((stdout || "{}"));
            } catch (error) {
                this._setStatus(`refresh ungültige Antwort: ${error.message}`);
                return;
            }

            this._setStatus(`cache: ${payload.entries} Einträge`);
            this._runSearch();
        });
    }

    _toTrimmed(value) {
        return (value || "").trim();
    }

    _shortText(value, maxLength = 140) {
        const text = this._toTrimmed(value).replace(/\s+/g, " ");
        if (text.length <= maxLength) {
            return text;
        }
        return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
    }

    _boundedInt(value, fallback, minValue, maxValue) {
        const parsed = Number(value);
        const normalized = Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
        return Math.max(minValue, Math.min(normalized, maxValue));
    }

    _getActiveFilters() {
        return {
            sender: this._toTrimmed(this.senderFilter),
            genre: this._toTrimmed(this.genreFilter),
            topic: this._toTrimmed(this.topicFilter),
            title: this._toTrimmed(this.titleFilter),
            themeTitle: this._toTrimmed(this.themeTitleFilter),
            somewhere: this._toTrimmed(this.somewhereFilter),
            maxDays: this._boundedInt(this.maxDaysFilter, 0, 0, 50),
            minDuration: this._boundedInt(this.minDurationFilter, 0, 0, 150),
            maxDuration: this._boundedInt(this.maxDurationFilter, 150, 0, 150),
            onlyNew: Boolean(this.onlyNewFilter),
            onlyBookmarks: Boolean(this.onlyBookmarksFilter),
            hideHistory: Boolean(this.hideHistoryFilter),
            podcastMode: this._getPodcastMode()
        };
    }

    _isBookmarkFilterOnly(filters = this._getActiveFilters()) {
        return filters.onlyBookmarks &&
            !filters.sender &&
            !filters.genre &&
            !filters.topic &&
            !filters.title &&
            !filters.themeTitle &&
            !filters.somewhere &&
            filters.maxDays === 0 &&
            filters.minDuration === 0 &&
            filters.maxDuration === 150 &&
            !filters.onlyNew &&
            !filters.hideHistory &&
            filters.podcastMode === "all" &&
            this._getActiveSearchQuery() === "";
    }

    _getPodcastMode(value = this.podcastFilter) {
        const mode = this._toTrimmed(value).toLowerCase();
        return mode === "only" || mode === "none" ? mode : "all";
    }

    _getBlacklistMode() {
        const mode = this._toTrimmed(this.blacklistMode).toLowerCase();
        if (mode === "hide" || mode === "only") {
            return mode;
        }
        return "off";
    }

    _shortFilterValue(value) {
        const clean = this._toTrimmed(value).replace(/\s+/g, " ");
        if (clean.length <= 32) {
            return clean;
        }
        return `${clean.slice(0, 29)}...`;
    }

    _refreshFilterSummary() {
        if (!this._filterSummaryItem) {
            return;
        }
        const filters = this._getActiveFilters();
        const active = [];
        if (filters.sender.length > 0) {
            active.push(`S:${this._shortFilterValue(filters.sender)}`);
        }
        if (filters.genre.length > 0) {
            active.push(`G:${this._shortFilterValue(filters.genre)}`);
        }
        if (filters.topic.length > 0) {
            active.push(`T:${this._shortFilterValue(filters.topic)}`);
        }
        if (filters.title.length > 0) {
            active.push(`Titel:${this._shortFilterValue(filters.title)}`);
        }
        if (filters.themeTitle.length > 0) {
            active.push(`Thema/Titel:${this._shortFilterValue(filters.themeTitle)}`);
        }
        if (filters.somewhere.length > 0) {
            active.push(`Irgendwo:${this._shortFilterValue(filters.somewhere)}`);
        }
        if (filters.maxDays > 0) {
            active.push(`Tage:${filters.maxDays}`);
        }
        if (filters.minDuration > 0) {
            active.push(`Min:${filters.minDuration}`);
        }
        if (filters.maxDuration < 150) {
            active.push(`Max:${filters.maxDuration}`);
        }
        if (filters.onlyNew) {
            active.push("nur neue");
        }
        if (filters.onlyBookmarks) {
            active.push("nur Bookmarks");
        }
        if (filters.hideHistory) {
            active.push("ohne Verlauf");
        }
        if (filters.podcastMode === "only") {
            active.push("Podcast:nur");
        } else if (filters.podcastMode === "none") {
            active.push("Podcast:keine");
        }
        const blacklistMode = this._getBlacklistMode();
        const modeText = blacklistMode === "hide" ? "BL: ausblenden" : blacklistMode === "only" ? "BL: Whitelist" : "BL: aus";
        this._filterSummaryItem.label.text = active.length
            ? `Filter: ${active.join(" · ")} · ${modeText}`
            : `Filter: keine · ${modeText}`;
        if (this._clearFiltersItem) {
            this._clearFiltersItem.setSensitive(active.length > 0);
        }
        if (this._bookmarkFilterToggleItem) {
            this._bookmarkFilterToggleItem.label.text = this._isBookmarkFilterOnly(filters)
                ? "Bookmark-Filter ausschalten"
                : "Bookmarks anzeigen";
        }
    }

    _filterSnapshot() {
        const filters = this._getActiveFilters();
        return {
            searchQuery: this._getActiveSearchQuery(),
            sender: filters.sender,
            genre: filters.genre,
            topic: filters.topic,
            title: filters.title,
            themeTitle: filters.themeTitle,
            somewhere: filters.somewhere,
            maxDays: filters.maxDays,
            minDuration: filters.minDuration,
            maxDuration: filters.maxDuration,
            onlyNew: filters.onlyNew,
            onlyBookmarks: filters.onlyBookmarks,
            hideHistory: filters.hideHistory,
            podcastMode: filters.podcastMode
        };
    }

    _applyFilterSnapshot(snapshot, statusText) {
        this._isSyncingSearchQueryFromSettings = true;
        this._isSyncingFilterSettingsFromSettings = true;
        try {
            this.searchQuery = snapshot.searchQuery;
            this._activeSearchQuery = snapshot.searchQuery;
            this.senderFilter = snapshot.sender;
            this.genreFilter = snapshot.genre;
            this.topicFilter = snapshot.topic;
            this.titleFilter = snapshot.title;
            this.themeTitleFilter = snapshot.themeTitle;
            this.somewhereFilter = snapshot.somewhere;
            this.maxDaysFilter = snapshot.maxDays;
            this.minDurationFilter = snapshot.minDuration;
            this.maxDurationFilter = snapshot.maxDuration;
            this.onlyNewFilter = snapshot.onlyNew;
            this.onlyBookmarksFilter = snapshot.onlyBookmarks;
            this.hideHistoryFilter = snapshot.hideHistory;
            this.podcastFilter = snapshot.podcastMode;
            this.settings.setValue("search-query", snapshot.searchQuery);
            this.settings.setValue("sender-filter", snapshot.sender);
            this.settings.setValue("genre-filter", snapshot.genre);
            this.settings.setValue("topic-filter", snapshot.topic);
            this.settings.setValue("title-filter", snapshot.title);
            this.settings.setValue("theme-title-filter", snapshot.themeTitle);
            this.settings.setValue("somewhere-filter", snapshot.somewhere);
            this.settings.setValue("max-days-filter", snapshot.maxDays);
            this.settings.setValue("min-duration-filter", snapshot.minDuration);
            this.settings.setValue("max-duration-filter", snapshot.maxDuration);
            this.settings.setValue("only-new-filter", snapshot.onlyNew);
            this.settings.setValue("only-bookmarks-filter", snapshot.onlyBookmarks);
            this.settings.setValue("hide-history-filter", snapshot.hideHistory);
            this.settings.setValue("podcast-filter", snapshot.podcastMode);
            if (this._searchEntry && this._searchEntry.get_text() !== snapshot.searchQuery) {
                this._searchEntry.set_text(snapshot.searchQuery);
            }
        } finally {
            this._isSyncingSearchQueryFromSettings = false;
            this._isSyncingFilterSettingsFromSettings = false;
        }

        this._refreshFilterSummary();
        this._setStatus(statusText);
        this._runSearch(snapshot.searchQuery);
    }

    _toggleBookmarksFilter() {
        const filters = this._getActiveFilters();
        if (this._isBookmarkFilterOnly(filters)) {
            const restore = this._bookmarkFilterSnapshot || this._filterSnapshot();
            restore.onlyBookmarks = this._bookmarkFilterSnapshot ? restore.onlyBookmarks : false;
            this._bookmarkFilterSnapshot = null;
            this._applyFilterSnapshot(restore, "Bookmark-Filter ausgeschaltet");
            return;
        }

        this._bookmarkFilterSnapshot = this._filterSnapshot();
        this._applyFilterSnapshot({
            searchQuery: "",
            sender: "",
            genre: "",
            topic: "",
            title: "",
            themeTitle: "",
            somewhere: "",
            maxDays: 0,
            minDuration: 0,
            maxDuration: 150,
            onlyNew: false,
            onlyBookmarks: true,
            hideHistory: false,
            podcastMode: "all"
        }, "Bookmarks anzeigen");
    }

    _profileBlacklistMode(value) {
        const mode = this._toTrimmed(value).toLowerCase();
        return mode === "off" || mode === "hide" || mode === "only" ? mode : "hide";
    }

    _profileMaxHits(value) {
        return Math.max(1, Math.min(Number(value) || 20, 100));
    }

    _profileBool(value) {
        if (typeof value === "boolean") {
            return value;
        }
        if (typeof value === "number") {
            return value !== 0;
        }
        const text = this._toTrimmed(value).toLowerCase();
        return text === "1" || text === "true" || text === "yes" || text === "on";
    }

    _currentFilterProfileArgs(name = "") {
        const filters = this._getActiveFilters();
        const args = [
            "filter-profile-save",
            `--search-query=${this._getActiveSearchQuery()}`,
            `--sender=${filters.sender}`,
            `--genre=${filters.genre}`,
            `--topic=${filters.topic}`,
            `--title=${filters.title}`,
            `--theme-title=${filters.themeTitle}`,
            `--somewhere=${filters.somewhere}`,
            `--blacklist-mode=${this._getBlacklistMode()}`,
            `--max-hits=${this._profileMaxHits(this.maxHits)}`,
            `--max-days=${filters.maxDays}`,
            `--min-duration=${filters.minDuration}`,
            `--max-duration=${filters.maxDuration}`,
            `--podcast-mode=${filters.podcastMode}`
        ];
        if (filters.onlyNew) {
            args.push("--only-new");
        }
        if (filters.onlyBookmarks) {
            args.push("--only-bookmarks");
        }
        if (filters.hideHistory) {
            args.push("--hide-history");
        }
        if (name) {
            args.push(`--name=${name}`);
        }
        return args;
    }

    _applyFilterProfile(profile) {
        if (!profile || typeof profile !== "object") {
            throw new Error("ungültiges Filterprofil");
        }
        const profileName = this._toTrimmed(profile.name);
        const name = profileName || "Filterprofil";
        const nextSearchQuery = this._toTrimmed(profile.search_query);
        const nextSender = this._toTrimmed(profile.sender);
        const nextGenre = this._toTrimmed(profile.genre);
        const nextTopic = this._toTrimmed(profile.topic);
        const nextTitle = this._toTrimmed(profile.title);
        const nextThemeTitle = this._toTrimmed(profile.theme_title);
        const nextSomewhere = this._toTrimmed(profile.somewhere);
        const nextBlacklistMode = this._profileBlacklistMode(profile.blacklist_mode);
        const nextMaxHits = this._profileMaxHits(profile.max_hits);
        const nextMaxDays = this._boundedInt(profile.max_days, 0, 0, 50);
        const nextMinDuration = this._boundedInt(profile.min_duration, 0, 0, 150);
        const nextMaxDuration = this._boundedInt(profile.max_duration, 150, 0, 150);
        const nextOnlyNew = this._profileBool(profile.only_new);
        const nextOnlyBookmarks = this._profileBool(profile.only_bookmarks);
        const nextHideHistory = this._profileBool(profile.hide_history);
        const nextPodcastMode = this._getPodcastMode(profile.podcast_mode);
        this._bookmarkFilterSnapshot = null;

        this._isSyncingSearchQueryFromSettings = true;
        this._isSyncingFilterSettingsFromSettings = true;
        try {
            this.searchQuery = nextSearchQuery;
            this._activeSearchQuery = nextSearchQuery;
            this.senderFilter = nextSender;
            this.genreFilter = nextGenre;
            this.topicFilter = nextTopic;
            this.titleFilter = nextTitle;
            this.themeTitleFilter = nextThemeTitle;
            this.somewhereFilter = nextSomewhere;
            this.blacklistMode = nextBlacklistMode;
            this.maxHits = nextMaxHits;
            this.maxDaysFilter = nextMaxDays;
            this.minDurationFilter = nextMinDuration;
            this.maxDurationFilter = nextMaxDuration;
            this.onlyNewFilter = nextOnlyNew;
            this.onlyBookmarksFilter = nextOnlyBookmarks;
            this.hideHistoryFilter = nextHideHistory;
            this.podcastFilter = nextPodcastMode;
            this.settings.setValue("search-query", nextSearchQuery);
            this.settings.setValue("sender-filter", nextSender);
            this.settings.setValue("genre-filter", nextGenre);
            this.settings.setValue("topic-filter", nextTopic);
            this.settings.setValue("title-filter", nextTitle);
            this.settings.setValue("theme-title-filter", nextThemeTitle);
            this.settings.setValue("somewhere-filter", nextSomewhere);
            this.settings.setValue("blacklist-mode", nextBlacklistMode);
            this.settings.setValue("max-hits", nextMaxHits);
            this.settings.setValue("max-days-filter", nextMaxDays);
            this.settings.setValue("min-duration-filter", nextMinDuration);
            this.settings.setValue("max-duration-filter", nextMaxDuration);
            this.settings.setValue("only-new-filter", nextOnlyNew);
            this.settings.setValue("only-bookmarks-filter", nextOnlyBookmarks);
            this.settings.setValue("hide-history-filter", nextHideHistory);
            this.settings.setValue("podcast-filter", nextPodcastMode);
            if (this._searchEntry && this._searchEntry.get_text() !== nextSearchQuery) {
                this._searchEntry.set_text(nextSearchQuery);
            }
        } finally {
            this._isSyncingSearchQueryFromSettings = false;
            this._isSyncingFilterSettingsFromSettings = false;
        }

        this._refreshFilterSummary();
        if (profileName) {
            this._currentFilterProfileName = profileName;
        }
        this._setStatus(`Filterprofil geladen: ${name}`);
        this._runSearch();
    }

    _saveCurrentFilterProfile(name = "") {
        this._setStatus("Filterprofil wird gespeichert ...");
        this._runHelper(this._currentFilterProfileArgs(name), (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`Filterprofil konnte nicht gespeichert werden: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            let payload = {};
            try {
                payload = JSON.parse(stdout || "{}");
            } catch (error) {
                this._setStatus(`Filterprofil ungültige Antwort: ${error.message}`);
                return;
            }
            if (payload.status !== "ok" || !payload.profile) {
                this._setStatus("Filterprofil: unerwartete Antwort");
                return;
            }
            const savedName = this._toTrimmed(payload.profile.name) || "Filter";
            this._currentFilterProfileName = savedName;
            this._setStatus(`Filterprofil gespeichert: ${savedName}`);
            this._refreshFilterProfilesMenu();
        });
    }

    _currentFilterProfileNameOrStatus(actionLabel) {
        const name = this._toTrimmed(this._currentFilterProfileName);
        if (!name) {
            this._setStatus(`${actionLabel}: kein aktuelles Filterprofil`);
            return "";
        }
        return name;
    }

    _reloadCurrentFilterProfile() {
        const name = this._currentFilterProfileNameOrStatus("Aktuelles Filterprofil wieder laden");
        if (!name) {
            return;
        }
        this._setStatus(`Filterprofil wird neu geladen: ${name}`);
        this._runHelper([
            "filter-profile-get",
            `--name=${name}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`Filterprofil konnte nicht neu geladen werden: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            let payload = {};
            try {
                payload = JSON.parse(stdout || "{}");
            } catch (error) {
                this._setStatus(`Filterprofil ungültige Antwort: ${error.message}`);
                return;
            }
            if (payload.status !== "ok" || !payload.profile) {
                this._setStatus("Filterprofil: unerwartete Antwort");
                return;
            }
            try {
                this._applyFilterProfile(payload.profile);
            } catch (error) {
                this._setStatus(`Filterprofil konnte nicht neu geladen werden: ${error.message || error}`);
            }
        });
    }

    _saveActiveFilterProfile() {
        const name = this._currentFilterProfileNameOrStatus("Filtereinstellungen in aktuellem Filterprofil speichern");
        if (!name) {
            return;
        }
        this._saveCurrentFilterProfile(name);
    }

    _removeCurrentFilterProfile() {
        const name = this._currentFilterProfileNameOrStatus("Aktuelles Filterprofil löschen");
        if (!name) {
            return;
        }
        this._setStatus(`Filterprofil wird gelöscht: ${name}`);
        this._runHelper([
            "filter-profile-remove",
            `--name=${name}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`Filterprofil konnte nicht gelöscht werden: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            let payload = {};
            try {
                payload = JSON.parse(stdout || "{}");
            } catch (error) {
                this._setStatus(`Filterprofil ungültige Antwort: ${error.message}`);
                return;
            }
            if (payload.status !== "ok") {
                this._setStatus("Filterprofil: unerwartete Antwort");
                return;
            }
            if ((payload.removed || 0) > 0) {
                this._currentFilterProfileName = "";
            }
            this._refreshFilterProfilesMenu();
            this._setStatus(`Filterprofil gelöscht: ${payload.removed || 0}`);
        });
    }

    _renameCurrentFilterProfile() {
        const name = this._currentFilterProfileNameOrStatus("Aktuelles Filterprofil umbenennen");
        if (!name) {
            return;
        }
        this._launchFilterProfilesDialog(name, name);
    }

    _sortFilterProfiles() {
        this._setStatus("Filterprofile werden sortiert ...");
        this._runHelper(["filter-profile-sort"], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`Filterprofile konnten nicht sortiert werden: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            let payload = {};
            try {
                payload = JSON.parse(stdout || "{}");
            } catch (error) {
                this._setStatus(`Filterprofile ungültige Antwort: ${error.message}`);
                return;
            }
            if (payload.status !== "ok") {
                this._setStatus("Filterprofile: unerwartete Antwort");
                return;
            }
            this._refreshFilterProfilesMenu();
            this._setStatus(`Filterprofile sortiert: ${payload.count || 0}`);
        });
    }

    _resetFilterProfiles() {
        this._setStatus("Filterprofile werden wiederhergestellt ...");
        this._runHelper(["filter-profile-reset"], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`Filterprofile konnten nicht wiederhergestellt werden: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            let payload = {};
            try {
                payload = JSON.parse(stdout || "{}");
            } catch (error) {
                this._setStatus(`Filterprofile ungültige Antwort: ${error.message}`);
                return;
            }
            if (payload.status !== "ok") {
                this._setStatus("Filterprofile: unerwartete Antwort");
                return;
            }
            this._currentFilterProfileName = "";
            this._refreshFilterProfilesMenu();
            this._setStatus(`Filterprofile wiederhergestellt: ${payload.count || 0}`);
        });
    }

    _clearFilterProfiles() {
        this._setStatus("Filterprofile werden gelöscht ...");
        this._runHelper(["filter-profile-clear"], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`Filterprofile konnten nicht gelöscht werden: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            let payload = {};
            try {
                payload = JSON.parse(stdout || "{}");
            } catch (error) {
                this._setStatus(`Filterprofile ungültige Antwort: ${error.message}`);
                return;
            }
            if (payload.status !== "ok") {
                this._setStatus("Filterprofile: unerwartete Antwort");
                return;
            }
            this._currentFilterProfileName = "";
            this._refreshFilterProfilesMenu();
            this._setStatus(`Filterprofile gelöscht: ${payload.removed || 0}`);
        });
    }

    _refreshFilterProfilesMenu() {
        if (!this._filterProfilesListSection) {
            return;
        }
        this._runHelper(["filter-profile-list"], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._renderFilterProfiles([], "Profile nicht verfügbar");
                this._setStatus(`Filterprofile konnten nicht geladen werden: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            let payload = {};
            try {
                payload = JSON.parse(stdout || "{}");
            } catch (error) {
                this._renderFilterProfiles([], "Profile ungültig");
                this._setStatus(`Filterprofile ungültige Antwort: ${error.message}`);
                return;
            }
            const profiles = Array.isArray(payload.results) ? payload.results : [];
            this._renderFilterProfiles(profiles);
        }, { channel: "profiles", replace: true });
    }

    _renderFilterProfiles(profiles, statusLabel = "") {
        const visibleProfiles = Array.isArray(profiles) ? profiles.slice(0, 20) : [];
        while (this._filterProfileRows.length < visibleProfiles.length) {
            const row = new PopupMenu.PopupMenuItem("");
            row._atcinnaData = null;
            row.connect("activate", () => {
                try {
                    this._applyFilterProfile(row._atcinnaData || {});
                } catch (error) {
                    this._setStatus(`Filterprofil konnte nicht geladen werden: ${error.message || error}`);
                }
            });
            row.actor.hide();
            this._filterProfilesListSection.addMenuItem(row);
            this._filterProfileRows.push(row);
        }
        for (let index = 0; index < visibleProfiles.length; index += 1) {
            const row = this._filterProfileRows[index];
            row._atcinnaData = visibleProfiles[index];
            row.label.text = this._toTrimmed(visibleProfiles[index].name) || "Filterprofil";
            row.actor.show();
        }
        for (let index = visibleProfiles.length; index < this._filterProfileRows.length; index += 1) {
            this._filterProfileRows[index]._atcinnaData = null;
            this._filterProfileRows[index].actor.hide();
        }
        if (!this._filterProfileStatusItem) {
            this._filterProfileStatusItem = new PopupMenu.PopupMenuItem("");
            this._filterProfileStatusItem.actor.reactive = false;
            this._filterProfileStatusItem.actor.hide();
            this._filterProfilesListSection.addMenuItem(this._filterProfileStatusItem);
        }
        const message = statusLabel || (visibleProfiles.length ? "" : "Keine Profile");
        this._filterProfileStatusItem.label.text = message;
        if (message) {
            this._filterProfileStatusItem.actor.show();
        } else {
            this._filterProfileStatusItem.actor.hide();
        }
    }

    _clearFilters() {
        const filters = this._getActiveFilters();
        const hasAdvancedFilters = filters.title || filters.themeTitle || filters.somewhere ||
            filters.maxDays > 0 || filters.minDuration > 0 || filters.maxDuration < 150 ||
            filters.onlyNew || filters.onlyBookmarks || filters.hideHistory || filters.podcastMode !== "all";
        if (!filters.sender && !filters.genre && !filters.topic && !hasAdvancedFilters) {
            this._refreshFilterSummary();
            this._runSearch();
            return;
        }

        this._isSyncingFilterSettingsFromSettings = true;
        this._bookmarkFilterSnapshot = null;
        try {
            this.senderFilter = "";
            this.genreFilter = "";
            this.topicFilter = "";
            this.titleFilter = "";
            this.themeTitleFilter = "";
            this.somewhereFilter = "";
            this.maxDaysFilter = 0;
            this.minDurationFilter = 0;
            this.maxDurationFilter = 150;
            this.onlyNewFilter = false;
            this.onlyBookmarksFilter = false;
            this.hideHistoryFilter = false;
            this.podcastFilter = "all";
            this.settings.setValue("sender-filter", "");
            this.settings.setValue("genre-filter", "");
            this.settings.setValue("topic-filter", "");
            this.settings.setValue("title-filter", "");
            this.settings.setValue("theme-title-filter", "");
            this.settings.setValue("somewhere-filter", "");
            this.settings.setValue("max-days-filter", 0);
            this.settings.setValue("min-duration-filter", 0);
            this.settings.setValue("max-duration-filter", 150);
            this.settings.setValue("only-new-filter", false);
            this.settings.setValue("only-bookmarks-filter", false);
            this.settings.setValue("hide-history-filter", false);
            this.settings.setValue("podcast-filter", "all");
        } finally {
            this._isSyncingFilterSettingsFromSettings = false;
        }

        this._refreshFilterSummary();
        this._runSearch();
    }

    _onFilterSettingsChanged() {
        if (this._isSyncingFilterSettingsFromSettings) {
            return;
        }
        this._bookmarkFilterSnapshot = null;
        this._refreshFilterSummary();
        this._runSearch();
    }

    _runSearch(searchQuery = null) {
        this._setStatus("suche im Katalog ...");
        const query = searchQuery === null ? this._getActiveSearchQuery() : searchQuery;
        const maxHits = Math.max(1, Math.min(Number(this.maxHits) || 20, 100));
        const filters = this._getActiveFilters();
        const args = [
            "search",
            `--query=${query}`,
            `--max=${maxHits}`
        ];
        const blacklistMode = this._getBlacklistMode();
        args.push(`--blacklist-mode=${blacklistMode}`);

        if (filters.sender.length > 0) {
            args.push(`--sender=${filters.sender}`);
        }
        if (filters.genre.length > 0) {
            args.push(`--genre=${filters.genre}`);
        }
        if (filters.topic.length > 0) {
            args.push(`--topic=${filters.topic}`);
        }
        if (filters.title.length > 0) {
            args.push(`--title=${filters.title}`);
        }
        if (filters.themeTitle.length > 0) {
            args.push(`--theme-title=${filters.themeTitle}`);
        }
        if (filters.somewhere.length > 0) {
            args.push(`--somewhere=${filters.somewhere}`);
        }
        if (filters.maxDays > 0) {
            args.push(`--max-days=${filters.maxDays}`);
        }
        if (filters.minDuration > 0) {
            args.push(`--min-duration=${filters.minDuration}`);
        }
        if (filters.maxDuration < 150) {
            args.push(`--max-duration=${filters.maxDuration}`);
        }
        if (filters.onlyNew) {
            args.push("--only-new");
        }
        if (filters.onlyBookmarks) {
            args.push("--only-bookmarks");
        }
        if (filters.hideHistory) {
            args.push("--hide-history");
        }
        if (filters.podcastMode !== "all") {
            args.push(`--podcast-mode=${filters.podcastMode}`);
        }

        this._runHelper(args, (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`suche fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                this._clearResults();
                return;
            }

            try {
                const payload = JSON.parse((stdout || "{}"));
                const results = Array.isArray(payload.results) ? payload.results : [];
                this._setStatus(`${payload.count || 0} Treffer für "${payload.query || query}"`);
                this._renderResults(results);
                this._loadSections();
            } catch (error) {
                this._setStatus(`Antwort ungültig: ${error.message}`);
                this._clearResults();
                this._clearHistoryAndFavorites();
            }
        }, { channel: "search", replace: true });
    }

    _runSearchNow() {
        const query = this._searchEntry ? this._searchEntry.get_text() : this.searchQuery || "";
        if (this._searchDebounceTimer > 0) {
            GLib.source_remove(this._searchDebounceTimer);
            this._searchDebounceTimer = 0;
        }
        this._activeSearchQuery = query;
        this._runSearch(query);
    }

    _openAppletSettings() {
        if (typeof this.configureApplet === "function") {
            this.configureApplet();
            this.menu.close();
            return;
        }
        this._setStatus("Einstellungen nicht verfügbar");
    }

    _toggleFilterSectionVisibility() {
        const nextValue = !this._boolSetting(this.showFilterSection, true);
        this.showFilterSection = nextValue;
        if (this.settings) {
            this.settings.setValue("show-filter-section", nextValue);
        }
        this._applySectionVisibility();
        this._setStatus(nextValue ? "Filter eingeblendet" : "Filter ausgeblendet");
    }

    _toggleInfoSectionVisibility() {
        const nextValue = !this._boolSetting(this.showInfoSection, true);
        this.showInfoSection = nextValue;
        if (this.settings) {
            this.settings.setValue("show-info-section", nextValue);
        }
        this._applySectionVisibility();
        this._setStatus(nextValue ? "Infos eingeblendet" : "Infos ausgeblendet");
    }

    _onSectionVisibilityChanged() {
        this._applySectionVisibility();
    }

    _onDarkThemeChanged() {
        this._applyDarkTheme();
    }

    _onColorThemeChanged() {
        this._applyColorTheme();
    }

    _applyDarkTheme() {
        const enabled = this._boolSetting(this.systemDarkTheme, false);
        if (!this.menu || !this.menu.actor) {
            return;
        }

        if (enabled) {
            this.menu.actor.add_style_class_name("atcinna-dark-surface");
        } else {
            this.menu.actor.remove_style_class_name("atcinna-dark-surface");
        }

        if (this._darkThemeItem && this._darkThemeItem.setToggleState) {
            this._darkThemeItem.setToggleState(enabled);
        }
    }

    _applyColorTheme() {
        const enabled = this._boolSetting(this.systemColorTheme1, false);
        if (!this.menu || !this.menu.actor) {
            return;
        }

        if (enabled) {
            this.menu.actor.add_style_class_name("atcinna-color-mode-1");
        } else {
            this.menu.actor.remove_style_class_name("atcinna-color-mode-1");
        }

        if (this._colorModeItem && this._colorModeItem.setToggleState) {
            this._colorModeItem.setToggleState(enabled);
        }
    }

    _applySectionVisibility() {
        this._setSectionVisible(this._filterSection, this._boolSetting(this.showFilterSection, true));
        this._setSectionVisible(this._infoSection, this._boolSetting(this.showInfoSection, true));
    }

    _setSectionVisible(section, visible) {
        if (!section || !section.actor) {
            return;
        }
        if (visible) {
            section.actor.show();
        } else {
            section.actor.hide();
        }
    }

    _boolSetting(value, fallback) {
        if (typeof value === "boolean") {
            return value;
        }
        return fallback;
    }

    _showHelpDialog() {
        this._setStatus("Hilfedialog geöffnet");
        const version = this.metadata && this.metadata.version ? this.metadata.version : "unbekannt";
        this._renderInfoSection([
            ["Bereich", "ATCinna-Applet Hilfeseiten"],
            ["Version", version],
            ["Suche", "Oben im Popup ein Schlüsselwort eintragen und Enter drücken."],
            ["Filter", "Unter Filter können bestehende Treffer-Listen per Sender, Genre, Thema, Titel eingegrenzt werden."],
            ["Blacklist", "Im Kontextmenü pro Eintrag sind Blacklist-Aktionen verfügbar."],
            ["Downloads", "Einträge können in die Download-Warteschlange gelegt oder direkt heruntergeladen werden."],
            ["Tastatur", "Popup kann mit Maus geöffnet und per Enter im Suchfeld ausgelöst werden."]
        ]);
    }

    _openWebHelp() {
        this._setStatus("Web-Anleitung wird geöffnet");
        this._xdgOpen("https://www.p2tools.de/atplayer/manual/");
    }

    _resetAppletSettings() {
        if (!this.settings) {
            this._setStatus("Einstellungen zurücksetzen nicht möglich: Konfiguration nicht verfügbar");
            return;
        }

        const defaults = {
            "search-query": "",
            "sender-filter": "",
            "genre-filter": "",
            "topic-filter": "",
            "title-filter": "",
            "theme-title-filter": "",
            "somewhere-filter": "",
            "blacklist-mode": "hide",
            "max-hits": 20,
            "max-days-filter": 0,
            "min-duration-filter": 0,
            "max-duration-filter": 150,
            "only-new-filter": false,
            "only-bookmarks-filter": false,
            "hide-history-filter": false,
            "podcast-filter": "all",
            "system-dark-theme": false,
            "system-color-theme-1": false,
            "show-filter-section": true,
            "show-info-section": true,
            "download-file-name-template": "%t-%T-%Z.mp4",
            "download-info-file": false,
            "download-show-notification": true,
            "download-dialog-error-show": true
        };
        const nextSearchQuery = defaults["search-query"];

        this._isSyncingFilterSettingsFromSettings = true;
        this._isSyncingSearchQueryFromSettings = true;
        try {
            this.searchQuery = nextSearchQuery;
            this.senderFilter = defaults["sender-filter"];
            this.genreFilter = defaults["genre-filter"];
            this.topicFilter = defaults["topic-filter"];
            this.titleFilter = defaults["title-filter"];
            this.themeTitleFilter = defaults["theme-title-filter"];
            this.somewhereFilter = defaults["somewhere-filter"];
            this.blacklistMode = defaults["blacklist-mode"];
            this.maxHits = defaults["max-hits"];
            this.maxDaysFilter = defaults["max-days-filter"];
            this.minDurationFilter = defaults["min-duration-filter"];
            this.maxDurationFilter = defaults["max-duration-filter"];
            this.onlyNewFilter = defaults["only-new-filter"];
            this.onlyBookmarksFilter = defaults["only-bookmarks-filter"];
            this.hideHistoryFilter = defaults["hide-history-filter"];
            this.podcastFilter = defaults["podcast-filter"];
            this.systemDarkTheme = defaults["system-dark-theme"];
            this.systemColorTheme1 = defaults["system-color-theme-1"];
            this.showFilterSection = defaults["show-filter-section"];
            this.showInfoSection = defaults["show-info-section"];
            this.downloadFileNameTemplate = defaults["download-file-name-template"];
            this.downloadInfoFile = defaults["download-info-file"];
            this.downloadShowNotification = defaults["download-show-notification"];
            this.downloadDialogErrorShow = defaults["download-dialog-error-show"];

            this.settings.setValue("search-query", defaults["search-query"]);
            this.settings.setValue("sender-filter", defaults["sender-filter"]);
            this.settings.setValue("genre-filter", defaults["genre-filter"]);
            this.settings.setValue("topic-filter", defaults["topic-filter"]);
            this.settings.setValue("title-filter", defaults["title-filter"]);
            this.settings.setValue("theme-title-filter", defaults["theme-title-filter"]);
            this.settings.setValue("somewhere-filter", defaults["somewhere-filter"]);
            this.settings.setValue("blacklist-mode", defaults["blacklist-mode"]);
            this.settings.setValue("max-hits", defaults["max-hits"]);
            this.settings.setValue("max-days-filter", defaults["max-days-filter"]);
            this.settings.setValue("min-duration-filter", defaults["min-duration-filter"]);
            this.settings.setValue("max-duration-filter", defaults["max-duration-filter"]);
            this.settings.setValue("only-new-filter", defaults["only-new-filter"]);
            this.settings.setValue("only-bookmarks-filter", defaults["only-bookmarks-filter"]);
            this.settings.setValue("hide-history-filter", defaults["hide-history-filter"]);
            this.settings.setValue("podcast-filter", defaults["podcast-filter"]);
            this.settings.setValue("system-dark-theme", defaults["system-dark-theme"]);
            this.settings.setValue("system-color-theme-1", defaults["system-color-theme-1"]);
            this.settings.setValue("show-filter-section", defaults["show-filter-section"]);
            this.settings.setValue("show-info-section", defaults["show-info-section"]);
            this.settings.setValue("download-file-name-template", defaults["download-file-name-template"]);
            this.settings.setValue("download-info-file", defaults["download-info-file"]);
            this.settings.setValue("download-show-notification", defaults["download-show-notification"]);
            this.settings.setValue("download-dialog-error-show", defaults["download-dialog-error-show"]);

            if (this._searchEntry && this._searchEntry.get_text() !== nextSearchQuery) {
                this._searchEntry.set_text(nextSearchQuery);
            }
            this._activeSearchQuery = nextSearchQuery;
        } finally {
            this._isSyncingSearchQueryFromSettings = false;
            this._isSyncingFilterSettingsFromSettings = false;
        }

        this._refreshFilterSummary();
        this._applySectionVisibility();
        this._applyDarkTheme();
        this._applyColorTheme();
        this._setStatus("Alle Programmeinstellungen auf Standard zurückgesetzt");
        this._renderInfoSection([
            ["Status", "Programmweite Sucheinstellungen wurden auf Standard zurückgesetzt."],
            ["Aktive Suche", this._activeSearchQuery || "leer"],
            ["Sender-Filter", "leer"],
            ["Genre-Filter", "leer"],
            ["Thema-Filter", "leer"],
            ["Titel-Filter", "leer"],
            ["Thema/Titel-Filter", "leer"],
            ["Irgendwo-Filter", "leer"],
            ["Blacklist-Modus", defaults["blacklist-mode"]],
            ["Max-Treffer", `${defaults["max-hits"]}`],
            ["Zeitraum", "alles"],
            ["Dauer", "alles"],
            ["Nur neue", "nein"],
            ["Nur Bookmarks", "nein"],
            ["Verlauf ausblenden", "nein"],
            ["Podcast", "alles"]
        ]);
        this._runSearch();
    }

    _showUpdateInfo() {
        const status = this._buildDbusStatus();
        const version = this.metadata && this.metadata.version ? this.metadata.version : "unbekannt";
        const info = status.version ? `installiert: ${status.version}` : "Version nicht ermittelbar";
        this._setStatus(`Update-Check: ${info}`);
        this._renderInfoSection([
            ["Version", version],
            ["Katalog-Pfad", this._helperPath],
            ["Refresh-Mirror", this.refreshMirror || ""],
            ["Letzter Status", info],
            ["Hinweis", "Automatische Onlineprüfung wird aus Sicherheitsgründen nicht gestartet."]
        ]);
    }

    _showAboutProgram() {
        const version = this.metadata && this.metadata.version ? this.metadata.version : "unbekannt";
        this._setStatus("Über dieses Programm");
        const iconPath = this.metadata && this.metadata.icon ? this.metadata.icon : "";
        this._renderInfoSection([
            ["Programm", "ATCinna"],
            ["Version", version],
            ["Architektur", "Java-freies Cinnamon-Applet (GJS + Python-Helper)"],
            ["Ziel", "ATPlayer-kompatiblen Audiokatalog schnell durchsuchen, filtern und laden"],
            ["UUID", UUID],
            ["Icon", iconPath],
            ["Datenzugriff", "Katalogcache lokal, Downloads über sicheren Helper"],
            ["Audioliste", this._audioListPath],
            ["Katalogdatenbank", this._catalogDbPath],
            ["Datenordner", this._dataDirPath],
            ["Einstellungen", this._settingsFilePath],
            ["Java", "Keine Java-Abhängigkeit im Applet"]
        ]);
    }

    _launchOwnedDialog(args, channel, label) {
        return this._runOwnedProcess(
            args,
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            (status, _stdout, stderr) => {
                if (status !== CMD_SUCCESS && !this._removed) {
                    this._setStatus(`${label} beendet: ${stderr || `Status ${status}`}`);
                }
            },
            { channel, replace: true }
        );
    }

    _launchSearchDialog() {
        if (this._removed) {
            return;
        }
        if (!GLib.file_test(this._searchDialogPath, GLib.FileTest.EXISTS | GLib.FileTest.IS_EXECUTABLE)) {
            this._setStatus("Suchdialog nicht verfügbar: Script fehlt");
            return;
        }
        const filters = this._getActiveFilters();
        const args = [
            this._searchDialogPath,
            `--download-folder=${this.downloadFolder || ""}`,
            `--blacklist-mode=${this._getBlacklistMode()}`
        ];
        for (const [name, value] of [
            ["sender", filters.sender],
            ["genre", filters.genre],
            ["topic", filters.topic],
            ["title", filters.title],
            ["theme-title", filters.themeTitle],
            ["somewhere", filters.somewhere]
        ]) {
            if (value) {
                args.push(`--${name}=${value}`);
            }
        }
        if (filters.maxDays > 0) {
            args.push(`--max-days=${filters.maxDays}`);
        }
        if (filters.minDuration > 0) {
            args.push(`--min-duration=${filters.minDuration}`);
        }
        if (filters.maxDuration < 150) {
            args.push(`--max-duration=${filters.maxDuration}`);
        }
        if (filters.onlyNew) {
            args.push("--only-new=true");
        }
        if (filters.onlyBookmarks) {
            args.push("--only-bookmarks=true");
        }
        if (filters.hideHistory) {
            args.push("--hide-history=true");
        }
        if (filters.podcastMode !== "all") {
            args.push(`--podcast-mode=${filters.podcastMode}`);
        }
        this._launchOwnedDialog(args, "search-dialog", "Suchdialog");
    }

    _launchBlacklistDialog() {
        if (this._removed) {
            return;
        }
        if (!GLib.file_test(this._blacklistDialogPath, GLib.FileTest.EXISTS | GLib.FileTest.IS_EXECUTABLE)) {
            this._setStatus("Blacklist-Dialog nicht verfügbar: Script fehlt");
            return;
        }
        this._launchOwnedDialog([this._blacklistDialogPath], "blacklist-dialog", "Blacklist-Dialog");
    }

    _launchFilterProfilesDialog(selectName = "", renameName = "") {
        if (this._removed) {
            return;
        }
        if (!GLib.file_test(this._filterProfilesDialogPath, GLib.FileTest.EXISTS | GLib.FileTest.IS_EXECUTABLE)) {
            this._setStatus("Filterprofil-Dialog nicht verfügbar: Script fehlt");
            return;
        }
        const filters = this._getActiveFilters();
        const args = [
            this._filterProfilesDialogPath,
            `--search-query=${this._getActiveSearchQuery()}`,
            `--sender=${filters.sender}`,
            `--genre=${filters.genre}`,
            `--topic=${filters.topic}`,
            `--title=${filters.title}`,
            `--theme-title=${filters.themeTitle}`,
            `--somewhere=${filters.somewhere}`,
            `--blacklist-mode=${this._getBlacklistMode()}`,
            `--max-hits=${this._profileMaxHits(this.maxHits)}`,
            `--max-days=${filters.maxDays}`,
            `--min-duration=${filters.minDuration}`,
            `--max-duration=${filters.maxDuration}`,
            `--only-new=${filters.onlyNew ? "true" : "false"}`,
            `--only-bookmarks=${filters.onlyBookmarks ? "true" : "false"}`,
            `--hide-history=${filters.hideHistory ? "true" : "false"}`,
            `--podcast-mode=${filters.podcastMode}`
        ];
        if (selectName) {
            args.push(`--select-name=${selectName}`);
        }
        if (renameName) {
            args.push(`--rename-name=${renameName}`);
        }
        this._launchOwnedDialog(args, "filter-profiles-dialog", "Filterprofil-Dialog");
    }

    _onSearchInputChanged() {
        if (this._isSyncingSearchQueryFromSettings) {
            return;
        }
        if (this._searchDebounceTimer > 0) {
            GLib.source_remove(this._searchDebounceTimer);
            this._searchDebounceTimer = 0;
        }

        this._searchDebounceTimer = Mainloop.timeout_add(350, () => {
            this._searchDebounceTimer = 0;
            this._runSearchNow();
            return GLib.SOURCE_REMOVE;
        });
    }

    _renderResults(results, clearRelatedSections = true) {
        if (clearRelatedSections) {
            this._resultSelectionItems.clear();
            this._clearHistoryAndFavorites();
        }
        const visibleResults = Array.isArray(results) ? results.slice(0, 100) : [];
        this._resultItemsCache = visibleResults;
        this._pruneResultSelection();
        if (!visibleResults.length) {
            this._setResultStaticVisibility(false);
            this._hideUnusedResultRows(0);
            this._ensureResultEmptyItem();
            this._resultEmptyItem.actor.show();
            this._updateResultSelectionActionState();
            return;
        }

        this._ensureResultActions();
        this._setResultStaticVisibility(true);
        if (this._resultEmptyItem) {
            this._resultEmptyItem.actor.hide();
        }
        while (this._resultRows.length < visibleResults.length) {
            this._resultRows.push(this._createResultRow());
        }
        for (let index = 0; index < visibleResults.length; index += 1) {
            this._updateResultRow(this._resultRows[index], visibleResults[index]);
        }
        this._hideUnusedResultRows(visibleResults.length);
        this._updateResultSelectionActionState();
    }

    _ensureResultActions() {
        if (this._resultActionsInitialized) {
            return;
        }
        this._setupResultActions();
        this._resultActionsInitialized = true;
    }

    _ensureResultEmptyItem() {
        if (this._resultEmptyItem) {
            return;
        }
        this._resultEmptyItem = new PopupMenu.PopupMenuItem("keine Treffer");
        this._resultEmptyItem.actor.reactive = false;
        this._resultsSection.addMenuItem(this._resultEmptyItem);
    }

    _setResultStaticVisibility(visible) {
        for (const item of this._resultStaticItems) {
            if (visible) {
                item.actor.show();
            } else {
                item.actor.hide();
            }
        }
    }

    _menuTreeContainsActor(menu, actor) {
        if (!menu || !actor) {
            return false;
        }
        const menuActor = menu.actor;
        if (menuActor && (menuActor === actor || (typeof menuActor.contains === "function" && menuActor.contains(actor)))) {
            return true;
        }
        if (typeof menu._getMenuItems !== "function") {
            return false;
        }
        const items = menu._getMenuItems();
        if (!Array.isArray(items)) {
            return false;
        }
        for (const item of items) {
            const itemActor = item && item.actor;
            if (itemActor && (itemActor === actor || (typeof itemActor.contains === "function" && itemActor.contains(actor)))) {
                return true;
            }
            if (item && item.menu && this._menuTreeContainsActor(item.menu, actor)) {
                return true;
            }
        }
        return false;
    }

    _closePooledMenuTree(menu) {
        if (!menu) {
            return;
        }
        if (typeof menu._getMenuItems === "function") {
            const items = menu._getMenuItems();
            if (!Array.isArray(items)) {
                throw new Error("Pooled submenu children are unavailable");
            }
            for (let index = items.length - 1; index >= 0; index -= 1) {
                if (items[index] && items[index].menu) {
                    this._closePooledMenuTree(items[index].menu);
                }
            }
        }
        if (menu.isOpen === true) {
            if (typeof menu.close !== "function") {
                throw new Error("Pooled submenu close operation is unavailable");
            }
            const result = menu.close(false);
            if (result === false || menu.isOpen === true) {
                throw new Error("Pooled submenu remained open");
            }
        }
        if (menu.actor && typeof menu.actor.hide === "function") {
            menu.actor.hide();
        }
    }

    _hidePooledSubmenuRow(row) {
        if (!row || !row.actor) {
            return false;
        }
        const stage = typeof global !== "undefined" && global ? global.stage : null;
        const focus = stage && typeof stage.get_key_focus === "function" ? stage.get_key_focus() : null;
        const ownsFocus = Boolean(focus && (
            row.actor === focus ||
            (typeof row.actor.contains === "function" && row.actor.contains(focus)) ||
            this._menuTreeContainsActor(row.menu, focus)
        ));
        try {
            this._closePooledMenuTree(row.menu);
            if (typeof row.setActive === "function") {
                row.setActive(false);
            }
            if (ownsFocus) {
                const rootActor = this.menu && this.menu.actor && typeof this.menu.actor.grab_key_focus === "function"
                    ? this.menu.actor
                    : this.actor;
                if (!rootActor || typeof rootActor.grab_key_focus !== "function") {
                    throw new Error("Visible focus target is unavailable");
                }
                rootActor.grab_key_focus();
                const nextFocus = stage && typeof stage.get_key_focus === "function" ? stage.get_key_focus() : null;
                if (nextFocus && (
                    row.actor === nextFocus ||
                    (typeof row.actor.contains === "function" && row.actor.contains(nextFocus)) ||
                    this._menuTreeContainsActor(row.menu, nextFocus)
                )) {
                    throw new Error("Focus remained in a hidden pooled submenu");
                }
            }
            row._atcinnaData = null;
            row.actor.hide();
            return true;
        } catch (error) {
            this._logCleanupError(error);
            return false;
        }
    }

    _hideUnusedResultRows(startIndex) {
        for (let index = startIndex; index < this._resultRows.length; index += 1) {
            const row = this._resultRows[index];
            this._hidePooledSubmenuRow(row);
        }
    }

    _createResultRow() {
        const row = new PopupMenu.PopupSubMenuMenuItem("");
        row._atcinnaData = null;
        row._atcinnaFingerprint = "";
        row.actor.hide();
        row.menu.connect("open-state-changed", (_menu, isOpen) => {
            if (isOpen && !this._removed) {
                this._hydrateResultRow(row);
            }
        });
        this._resultsSection.addMenuItem(row);
        return row;
    }

    _updateResultRow(row, item) {
        const safeItem = item || {};
        row._atcinnaData = safeItem;
        const title = safeItem.title || "";
        const subtitle = [safeItem.sender || "", safeItem.genre || "", safeItem.topic || ""].filter(Boolean).join(" · ");
        const key = this._resultItemKey(safeItem);
        const selectionMark = key && this._resultSelectionItems.has(key) ? "[x]" : "[ ]";
        row.label.text = `${selectionMark} ${title}${subtitle ? ` — ${subtitle}` : ""}`;
        row.actor.show();
        if (row.menu.isOpen) {
            this._hydrateResultRow(row);
        }
    }

    _rowDataProxy(row) {
        if (!row._atcinnaDataProxy) {
            row._atcinnaDataProxy = new Proxy({}, {
                get(_target, property) {
                    const current = row._atcinnaData || {};
                    return current[property];
                },
                has(_target, property) {
                    const current = row._atcinnaData || {};
                    return property in current;
                },
                ownKeys() {
                    return Reflect.ownKeys(row._atcinnaData || {});
                },
                getOwnPropertyDescriptor(_target, property) {
                    const current = row._atcinnaData || {};
                    if (!Object.prototype.hasOwnProperty.call(current, property)) {
                        return undefined;
                    }
                    return {
                        configurable: true,
                        enumerable: true,
                        value: current[property],
                        writable: false
                    };
                }
            });
        }
        return row._atcinnaDataProxy;
    }

    _updateWebsiteAction(action, item) {
        if (!action) {
            return;
        }
        const hasWebsite = Boolean(item && this._toTrimmed(item.website || ""));
        action.setSensitive(hasWebsite);
        action.actor[hasWebsite ? "show" : "hide"]();
    }

    _hydrateResultRow(row) {
        const item = row._atcinnaData;
        if (!item) {
            return;
        }
        const fingerprint = JSON.stringify(item);
        if (row._atcinnaFingerprint === fingerprint) {
            return;
        }
        if (!row._atcinnaActionsInitialized) {
            const dynamicItem = this._rowDataProxy(row);
            const toggleSelection = new PopupMenu.PopupMenuItem("Auswahl umschalten");
            toggleSelection.connect("activate", () => this._runResultToggleSelection(row._atcinnaData));
            row.menu.addMenuItem(toggleSelection);

            const resultEntryResetSelection = new PopupMenu.PopupMenuItem("Tabelle zurücksetzen");
            resultEntryResetSelection.connect("activate", () => this._runResultResetSelection());
            row.menu.addMenuItem(resultEntryResetSelection);

            const play = new PopupMenu.PopupMenuItem("Abspielen");
            play.connect("activate", () => this._playItem(row._atcinnaData));
            row.menu.addMenuItem(play);

            row._atcinnaWebsiteAction = this._addWebsiteAction(row.menu, dynamicItem);
            this._addFilterActions(row.menu, dynamicItem);
            this._addInfoAction(row.menu, dynamicItem);
            this._addMetadataCopyActions(row.menu, dynamicItem);
            this._addHistoryActions(row.menu, dynamicItem);
            this._addBlacklistActions(row.menu, dynamicItem);

            const download = new PopupMenu.PopupMenuItem("Herunterladen");
            download.connect("activate", () => this._runDownload(row._atcinnaData));
            row.menu.addMenuItem(download);

            const save = new PopupMenu.PopupMenuItem("Speichern");
            save.connect("activate", () => this._runDownloadEnqueue(row._atcinnaData));
            row.menu.addMenuItem(save);

            const enqueue = new PopupMenu.PopupMenuItem("In Warteschlange legen");
            enqueue.connect("activate", () => this._runDownloadEnqueue(row._atcinnaData));
            row.menu.addMenuItem(enqueue);

            const addBookmark = new PopupMenu.PopupMenuItem("Neue Bookmarks anlegen");
            addBookmark.connect("activate", () => this._runBookmarkAdd(row._atcinnaData));
            row.menu.addMenuItem(addBookmark);

            const removeBookmark = new PopupMenu.PopupMenuItem("Bookmarks löschen");
            removeBookmark.connect("activate", () => this._runBookmarkRemove(row._atcinnaData));
            row.menu.addMenuItem(removeBookmark);
            row._atcinnaActionsInitialized = true;
        }
        this._updateWebsiteAction(row._atcinnaWebsiteAction, item);
        row._atcinnaFingerprint = fingerprint;
    }

    _setupResultActions() {
        const heading = new PopupMenu.PopupMenuItem("Treffer");
        heading.actor.reactive = false;
        heading.actor.add_style_class_name("atcinna-section-title");
        this._resultsSection.addMenuItem(heading);

        const selectAll = new PopupMenu.PopupMenuItem("Alles auswählen");
        selectAll.connect("activate", () => this._runResultSelectAll());
        this._resultsSection.addMenuItem(selectAll);

        const invertSelection = new PopupMenu.PopupMenuItem("Auswahl umkehren");
        invertSelection.connect("activate", () => this._runResultInvertSelection());
        this._resultsSection.addMenuItem(invertSelection);

        const resetSelection = new PopupMenu.PopupMenuItem("Tabelle zurücksetzen");
        resetSelection.connect("activate", () => this._runResultResetSelection());
        this._resultsSection.addMenuItem(resetSelection);

        const playSelected = new PopupMenu.PopupMenuItem("Alle markierten Audios abspielen");
        playSelected.connect("activate", () => this._runResultPlaySelected());
        this._resultsSection.addMenuItem(playSelected);

        const playMovie = new PopupMenu.PopupMenuItem("Film abspielen");
        playMovie.connect("activate", () => this._runResultPlayFirstSelected());
        this._resultsSection.addMenuItem(playMovie);

        const saveSelected = new PopupMenu.PopupMenuItem("Markierte Audios speichern");
        saveSelected.connect("activate", () => this._runResultSaveSelected());
        this._resultsSection.addMenuItem(saveSelected);

        const saveMovie = new PopupMenu.PopupMenuItem("Film speichern");
        saveMovie.connect("activate", () => this._runResultSaveFirstSelected());
        this._resultsSection.addMenuItem(saveMovie);

        const showInfoMovie = new PopupMenu.PopupMenuItem("Filminformation anzeigen");
        showInfoMovie.connect("activate", () => this._runResultShowInfoFirstSelected());
        this._resultsSection.addMenuItem(showInfoMovie);

        const copyAudioUrl = new PopupMenu.PopupMenuItem("Audio-URL kopieren");
        copyAudioUrl.connect("activate", () => this._runResultCopyAudioUrlFirstSelected());
        this._resultsSection.addMenuItem(copyAudioUrl);

        const copyTopic = new PopupMenu.PopupMenuItem("Thema in die Zwischenablage kopieren");
        copyTopic.connect("activate", () => this._runResultCopyTopicFirstSelected());
        this._resultsSection.addMenuItem(copyTopic);

        const copyTitle = new PopupMenu.PopupMenuItem("Titel in die Zwischenablage kopieren");
        copyTitle.connect("activate", () => this._runResultCopyTitleFirstSelected());
        this._resultsSection.addMenuItem(copyTitle);

        const blacklistMovie = new PopupMenu.PopupMenuItem("Blacklist-Eintrag für den Film erstellen");
        blacklistMovie.connect("activate", () => this._runResultBlacklistAddFirstSelected());
        this._resultsSection.addMenuItem(blacklistMovie);

        const blacklistTopic = new PopupMenu.PopupMenuItem("Thema direkt in die Blacklist einfügen");
        blacklistTopic.connect("activate", () => this._runResultBlacklistTopicFirstSelected());
        this._resultsSection.addMenuItem(blacklistTopic);

        const markShownSelected = new PopupMenu.PopupMenuItem("Filme als gesehen markieren");
        markShownSelected.connect("activate", () => this._runResultMarkShownSelected());
        this._resultsSection.addMenuItem(markShownSelected);

        const markUnshownSelected = new PopupMenu.PopupMenuItem("Filme als ungesehen markieren");
        markUnshownSelected.connect("activate", () => this._runResultMarkUnshownSelected());
        this._resultsSection.addMenuItem(markUnshownSelected);

        const bookmarkSelected = new PopupMenu.PopupMenuItem("Neue Bookmarks anlegen");
        bookmarkSelected.connect("activate", () => this._runResultBookmarkSelected());
        this._resultsSection.addMenuItem(bookmarkSelected);

        const removeBookmarksSelected = new PopupMenu.PopupMenuItem("Bookmarks löschen");
        removeBookmarksSelected.connect("activate", () => this._runResultRemoveBookmarksSelected());
        this._resultsSection.addMenuItem(removeBookmarksSelected);

        this._resultActionSelectAll = selectAll;
        this._resultActionInvertSelection = invertSelection;
        this._resultActionResetSelection = resetSelection;
        this._resultActionPlaySelected = playSelected;
        this._resultActionSaveSelected = saveSelected;
        this._resultActionPlayFirstSelected = playMovie;
        this._resultActionSaveFirstSelected = saveMovie;
        this._resultActionShowInfoFirstSelected = showInfoMovie;
        this._resultActionCopyAudioUrlFirstSelected = copyAudioUrl;
        this._resultActionCopyTopicFirstSelected = copyTopic;
        this._resultActionCopyTitleFirstSelected = copyTitle;
        this._resultActionBlacklistFilmFirstSelected = blacklistMovie;
        this._resultActionBlacklistTopicFirstSelected = blacklistTopic;
        this._resultActionMarkShownSelected = markShownSelected;
        this._resultActionMarkUnshownSelected = markUnshownSelected;
        this._resultActionBookmarkSelected = bookmarkSelected;
        this._resultActionRemoveBookmarksSelected = removeBookmarksSelected;
        this._resultStaticItems = [
            heading,
            selectAll,
            invertSelection,
            resetSelection,
            playSelected,
            playMovie,
            saveSelected,
            saveMovie,
            showInfoMovie,
            copyAudioUrl,
            copyTopic,
            copyTitle,
            blacklistMovie,
            blacklistTopic,
            markShownSelected,
            markUnshownSelected,
            bookmarkSelected,
            removeBookmarksSelected,
        ];
    }

    _runResultSelectAll() {
        for (const item of this._resultItemsCache) {
            const key = this._resultItemKey(item);
            if (key) {
                this._resultSelectionItems.add(key);
            }
        }
        this._renderResults(this._resultItemsCache, false);
        this._setStatus(`Treffer ausgewählt: ${this._getSelectedResultItems().length}`);
    }

    _runResultInvertSelection() {
        const nextSelection = new Set();
        for (const item of this._resultItemsCache) {
            const key = this._resultItemKey(item);
            if (key && !this._resultSelectionItems.has(key)) {
                nextSelection.add(key);
            }
        }
        this._resultSelectionItems = nextSelection;
        this._renderResults(this._resultItemsCache, false);
        this._setStatus(`Treffer ausgewählt: ${this._getSelectedResultItems().length}`);
    }

    _runResultResetSelection() {
        this._resultSelectionItems.clear();
        this._renderResults(this._resultItemsCache, false);
        this._setStatus("Tabelle zurückgesetzt");
    }

    _runResultToggleSelection(item) {
        const key = this._resultItemKey(item);
        if (!key) {
            this._setStatus("Auswahl umschalten fehlgeschlagen: keine URL");
            return;
        }
        if (this._resultSelectionItems.has(key)) {
            this._resultSelectionItems.delete(key);
        } else {
            this._resultSelectionItems.add(key);
        }
        this._renderResults(this._resultItemsCache, false);
    }

    _runResultPlaySelected() {
        this._runResultBatchAction(
            "Alle markierten Audios abspielen",
            this._getSelectedResultItems(),
            (item, callback) => {
                this._runHistoryAdd(item, (result) => {
                    if (!result) {
                        callback(false, 0);
                        return;
                    }
                    const opened = this._xdgOpen(item.url || "");
                    callback(opened, opened ? 1 : 0);
                });
            },
            false
        );
    }

    _runResultSaveSelected() {
        this._runResultBatchAction(
            "Markierte Audios speichern",
            this._getSelectedResultItems(),
            (item, callback) => this._runDownloadEnqueue(item, callback),
            true
        );
    }

    _runResultPlayFirstSelected() {
        const selectedItems = this._getSelectedResultItems();
        if (!selectedItems.length) {
            this._setStatus("Film abspielen: keine Auswahl");
            return;
        }
        this._playItem(selectedItems[0]);
    }

    _runResultSaveFirstSelected() {
        const selectedItems = this._getSelectedResultItems();
        if (!selectedItems.length) {
            this._setStatus("Film speichern: keine Auswahl");
            return;
        }
        this._runDownloadEnqueue(selectedItems[0]);
    }

    _runResultShowInfoFirstSelected() {
        const selectedItems = this._getSelectedResultItems();
        if (!selectedItems.length) {
            this._setStatus("Filminformation anzeigen: keine Auswahl");
            return;
        }
        this._setInfoSection(selectedItems[0]);
    }

    _runResultCopyTopicFirstSelected() {
        const selectedItems = this._getSelectedResultItems();
        if (!selectedItems.length) {
            this._setStatus("Thema in die Zwischenablage kopieren: keine Auswahl");
            return;
        }
        this._copyToClipboard(selectedItems[0].topic, "Thema in die Zwischenablage kopieren");
    }

    _runResultCopyAudioUrlFirstSelected() {
        const selectedItems = this._getSelectedResultItems();
        if (!selectedItems.length) {
            this._setStatus("Audio-URL kopieren: keine Auswahl");
            return;
        }
        this._copyToClipboard(selectedItems[0].url, "Audio-URL kopieren");
    }

    _runResultCopyTitleFirstSelected() {
        const selectedItems = this._getSelectedResultItems();
        if (!selectedItems.length) {
            this._setStatus("Titel in die Zwischenablage kopieren: keine Auswahl");
            return;
        }
        this._copyToClipboard(selectedItems[0].title, "Titel in die Zwischenablage kopieren");
    }

    _runResultBlacklistAddFirstSelected() {
        const selectedItems = this._getSelectedResultItems();
        if (!selectedItems.length) {
            this._setStatus("Blacklist-Eintrag für den Film erstellen: keine Auswahl");
            return;
        }
        const selectedItem = selectedItems[0];
        this._runBlacklistAdd(selectedItem, {
            sender: selectedItem.sender || "",
            genre: selectedItem.genre || "",
            topic: selectedItem.topic || "",
            title: selectedItem.title || ""
        });
    }

    _runResultBlacklistTopicFirstSelected() {
        const selectedItems = this._getSelectedResultItems();
        if (!selectedItems.length) {
            this._setStatus("Thema direkt in die Blacklist einfügen: keine Auswahl");
            return;
        }
        const selectedItem = selectedItems[0];
        if (!this._toTrimmed(selectedItem.topic || "")) {
            this._setStatus("Thema direkt in die Blacklist einfügen: kein Thema");
            return;
        }
        this._runBlacklistAdd(selectedItem, {
            topic: selectedItem.topic || ""
        });
    }

    _runResultBookmarkSelected() {
        this._runResultBatchAction(
            "Neue Bookmarks anlegen",
            this._getSelectedResultItems(),
            (item, callback) => this._runBookmarkAdd(item, callback),
            false,
            () => this._loadSections()
        );
    }

    _runResultRemoveBookmarksSelected() {
        this._runResultBatchAction(
            "Bookmarks löschen",
            this._getSelectedResultItems(),
            (item, callback) => this._runBookmarkRemove(item, callback),
            false,
            () => this._loadBookmarks()
        );
    }

    _runResultMarkShownSelected() {
        this._runResultBatchAction(
            "Filme als gesehen markieren",
            this._getSelectedResultItems(),
            (item, callback) => this._runHistoryAdd(item, callback),
            false,
            () => this._loadHistory()
        );
    }

    _runResultMarkUnshownSelected() {
        this._runResultBatchAction(
            "Filme als ungesehen markieren",
            this._getSelectedResultItems(),
            (item, callback) => this._runHistoryRemove(item, callback),
            false,
            () => this._loadHistory()
        );
    }

    _runResultBatchAction(label, items, action, refreshQueue, afterDone = null) {
        if (!Array.isArray(items) || !items.length) {
            this._setStatus(`${label}: keine Auswahl`);
            return;
        }

        let changed = 0;
        let failed = 0;
        const runNext = () => {
            if (!items.length) {
                if (refreshQueue) {
                    this._runQueueList();
                }
                if (afterDone) {
                    afterDone();
                }
                if (changed > 0) {
                    this._setStatus(`${label}: ${changed}`);
                } else if (failed > 0) {
                    this._setStatus(`${label}: ${failed} fehlgeschlagen`);
                } else {
                    this._setStatus(`${label}: keine Änderung`);
                }
                return;
            }

            const item = items.shift();
            action(item, (result, value) => {
                if (result) {
                    const numericValue = Number(value);
                    changed += (Number.isFinite(numericValue) ? numericValue : 0);
                } else {
                    failed += 1;
                }
                runNext();
            });
        };

        this._setStatus(`${label}: ${items.length}`);
        runNext();
    }

    _getSelectedResultItems() {
        if (!this._resultItemsCache.length) {
            return [];
        }
        return this._resultItemsCache
            .filter((item) => {
                const key = this._resultItemKey(item);
                return key && this._resultSelectionItems.has(key);
            })
            .slice(0, 20);
    }

    _resultItemKey(item) {
        const url = this._toTrimmed(item && item.url ? item.url : "");
        if (url) {
            return `url:${url}`;
        }
        return "";
    }

    _pruneResultSelection() {
        const visibleKeys = new Set();
        for (const item of this._resultItemsCache) {
            const key = this._resultItemKey(item);
            if (key) {
                visibleKeys.add(key);
            }
        }
        this._resultSelectionItems = new Set([...this._resultSelectionItems].filter((key) => visibleKeys.has(key)));
    }

    _updateResultSelectionActionState() {
        const selectableCount = this._resultItemsCache.filter((item) => this._resultItemKey(item)).length;
        const visibleSelectionCount = this._getSelectedResultItems().length;
        const hasSelection = visibleSelectionCount > 0;
        if (this._resultActionSelectAll) {
            this._resultActionSelectAll.setSensitive(selectableCount > 0);
        }
        if (this._resultActionInvertSelection) {
            this._resultActionInvertSelection.setSensitive(selectableCount > 0);
        }
        if (this._resultActionResetSelection) {
            this._resultActionResetSelection.setSensitive(hasSelection);
        }
        if (this._resultActionPlaySelected) {
            this._resultActionPlaySelected.setSensitive(hasSelection);
        }
        if (this._resultActionSaveSelected) {
            this._resultActionSaveSelected.setSensitive(hasSelection);
        }
        if (this._resultActionPlayFirstSelected) {
            this._resultActionPlayFirstSelected.setSensitive(hasSelection);
        }
        if (this._resultActionSaveFirstSelected) {
            this._resultActionSaveFirstSelected.setSensitive(hasSelection);
        }
        if (this._resultActionShowInfoFirstSelected) {
            this._resultActionShowInfoFirstSelected.setSensitive(hasSelection);
        }
        if (this._resultActionCopyAudioUrlFirstSelected) {
            this._resultActionCopyAudioUrlFirstSelected.setSensitive(hasSelection);
        }
        if (this._resultActionCopyTopicFirstSelected) {
            this._resultActionCopyTopicFirstSelected.setSensitive(hasSelection);
        }
        if (this._resultActionCopyTitleFirstSelected) {
            this._resultActionCopyTitleFirstSelected.setSensitive(hasSelection);
        }
        if (this._resultActionBlacklistFilmFirstSelected) {
            this._resultActionBlacklistFilmFirstSelected.setSensitive(hasSelection);
        }
        if (this._resultActionBlacklistTopicFirstSelected) {
            this._resultActionBlacklistTopicFirstSelected.setSensitive(hasSelection);
        }
        if (this._resultActionMarkShownSelected) {
            this._resultActionMarkShownSelected.setSensitive(hasSelection);
        }
        if (this._resultActionMarkUnshownSelected) {
            this._resultActionMarkUnshownSelected.setSensitive(hasSelection);
        }
        if (this._resultActionBookmarkSelected) {
            this._resultActionBookmarkSelected.setSensitive(hasSelection);
        }
        if (this._resultActionRemoveBookmarksSelected) {
            this._resultActionRemoveBookmarksSelected.setSensitive(hasSelection);
        }
        if (this._bookmarksAddSelectedItem) {
            this._bookmarksAddSelectedItem.setSensitive(hasSelection);
        }
        if (this._bookmarksRemoveSelectedItem) {
            this._bookmarksRemoveSelectedItem.setSensitive(hasSelection);
        }
    }

    _loadSections() {
        this._clearHistoryAndFavorites();
        this._loadHistory();
        this._loadBookmarks();
    }

    _setupQueueActions() {
        if (!this._queueSection) {
            return;
        }

        const heading = new PopupMenu.PopupMenuItem("Download-Warteschlange");
        heading.actor.reactive = false;
        heading.actor.add_style_class_name("atcinna-section-title");
        this._queueSection.addMenuItem(heading);

        const show = new PopupMenu.PopupMenuItem("Warteschlange anzeigen");
        show.connect("activate", () => this._runQueueList());
        this._queueSection.addMenuItem(show);

        const refresh = new PopupMenu.PopupMenuItem("Downloads aktualisieren");
        refresh.connect("activate", () => this._runQueueList(true));
        this._queueSection.addMenuItem(refresh);

        const showErrors = new PopupMenu.PopupMenuItem("Downloadfehler anzeigen");
        showErrors.connect("activate", () => this._runDownloadErrorList());
        this._queueSection.addMenuItem(showErrors);

        const clearErrors = new PopupMenu.PopupMenuItem("Downloadfehler löschen");
        clearErrors.connect("activate", () => this._runDownloadErrorClear());
        this._queueSection.addMenuItem(clearErrors);

        const runNext = new PopupMenu.PopupMenuItem("Nächsten Download starten");
        runNext.connect("activate", () => this._runQueueRunNext());
        this._queueSection.addMenuItem(runNext);

        const runSelected = new PopupMenu.PopupMenuItem("Downloads starten");
        runSelected.connect("activate", () => this._runQueueRunSelected());
        this._queueSection.addMenuItem(runSelected);

        const playSelected = new PopupMenu.PopupMenuItem("Audio (URL) abspielen");
        playSelected.connect("activate", () => this._runQueuePlaySelected());
        this._queueSection.addMenuItem(playSelected);

        const playStoredSelected = new PopupMenu.PopupMenuItem("Gespeichertes Audio (Datei) abspielen");
        playStoredSelected.connect("activate", () => this._runQueueOpenStoredSelected());
        this._queueSection.addMenuItem(playStoredSelected);

        const editSelected = new PopupMenu.PopupMenuItem("Download ändern");
        editSelected.connect("activate", () => this._runQueueEditSelected());
        this._queueSection.addMenuItem(editSelected);

        const copySelected = new PopupMenu.PopupMenuItem("Download (URL) kopieren");
        copySelected.connect("activate", () => this._runQueueCopySelected());
        this._queueSection.addMenuItem(copySelected);

        const copyGenreSelected = new PopupMenu.PopupMenuItem("Genre in die Zwischenablage kopieren");
        copyGenreSelected.connect("activate", () => this._runQueueCopyGenreFirstSelected());
        this._queueSection.addMenuItem(copyGenreSelected);

        const copyTopicSelected = new PopupMenu.PopupMenuItem("Thema in die Zwischenablage kopieren");
        copyTopicSelected.connect("activate", () => this._runQueueCopyTopicFirstSelected());
        this._queueSection.addMenuItem(copyTopicSelected);

        const copyTitleSelected = new PopupMenu.PopupMenuItem("Titel in die Zwischenablage kopieren");
        copyTitleSelected.connect("activate", () => this._runQueueCopyTitleFirstSelected());
        this._queueSection.addMenuItem(copyTitleSelected);

        const infoSelected = new PopupMenu.PopupMenuItem("Audioinformation anzeigen");
        infoSelected.connect("activate", () => this._runQueueShowInfoFirstSelected());
        this._queueSection.addMenuItem(infoSelected);

        const allDownloads = new PopupMenu.PopupSubMenuMenuItem("Alle Downloads");

        const runAll = new PopupMenu.PopupMenuItem("Alle Downloads starten");
        runAll.connect("activate", () => this._runQueueRunAll());
        allDownloads.menu.addMenuItem(runAll);

        const stopAll = new PopupMenu.PopupMenuItem("Alle Downloads stoppen");
        stopAll.connect("activate", () => this._runQueueCancelAll());
        allDownloads.menu.addMenuItem(stopAll);

        const stopQueued = new PopupMenu.PopupMenuItem("Alle wartenden Downloads stoppen");
        stopQueued.connect("activate", () => this._runQueueCancelQueued());
        allDownloads.menu.addMenuItem(stopQueued);

        const tidyDownloads = new PopupMenu.PopupMenuItem("Liste der Downloads aufräumen");
        tidyDownloads.connect("activate", () => this._runQueueClear());
        allDownloads.menu.addMenuItem(tidyDownloads);

        const selectAll = new PopupMenu.PopupMenuItem("Alles auswählen");
        selectAll.connect("activate", () => this._runQueueSelectAll());
        this._queueSection.addMenuItem(selectAll);

        const invertSelection = new PopupMenu.PopupMenuItem("Auswahl umkehren");
        invertSelection.connect("activate", () => this._runQueueInvertSelection());
        this._queueSection.addMenuItem(invertSelection);

        const resetSelection = new PopupMenu.PopupMenuItem("Tabelle zurücksetzen");
        resetSelection.connect("activate", () => this._runQueueResetSelection());
        this._queueSection.addMenuItem(resetSelection);

        const selectedDownloads = new PopupMenu.PopupSubMenuMenuItem("Downloads");

        const preferSelected = new PopupMenu.PopupMenuItem("Downloads vorziehen");
        preferSelected.connect("activate", () => this._runQueuePreferSelected());
        selectedDownloads.menu.addMenuItem(preferSelected);

        const putBackSelected = new PopupMenu.PopupMenuItem("Downloads zurückstellen");
        putBackSelected.connect("activate", () => this._runQueuePutBackSelected());
        selectedDownloads.menu.addMenuItem(putBackSelected);

        const cancelSelected = new PopupMenu.PopupMenuItem("Downloads stoppen");
        cancelSelected.connect("activate", () => this._runQueueCancelSelected());
        this._queueSection.addMenuItem(cancelSelected);

        const removeSelected = new PopupMenu.PopupMenuItem("Downloads aus Liste entfernen");
        removeSelected.connect("activate", () => this._runQueueRemoveSelected());
        selectedDownloads.menu.addMenuItem(removeSelected);

        this._queueSection.addMenuItem(selectedDownloads);

        this._queueSection.addMenuItem(allDownloads);

        const clearDone = new PopupMenu.PopupMenuItem("Erledigte entfernen");
        clearDone.connect("activate", () => this._runQueueClear());
        this._queueSection.addMenuItem(clearDone);

        const restore = new PopupMenu.PopupMenuItem("Gelöschte wieder anlegen");
        restore.connect("activate", () => this._runQueueUndo());
        this._queueSection.addMenuItem(restore);

        this._queueActionSelectAll = selectAll;
        this._queueActionInvertSelection = invertSelection;
        this._queueActionResetSelection = resetSelection;
        this._queueActionRunSelected = runSelected;
        this._queueActionPlaySelected = playSelected;
        this._queueActionPlayStoredSelected = playStoredSelected;
        this._queueActionEditSelected = editSelected;
        this._queueActionCopySelected = copySelected;
        this._queueActionCopyGenreSelected = copyGenreSelected;
        this._queueActionCopyTopicSelected = copyTopicSelected;
        this._queueActionCopyTitleSelected = copyTitleSelected;
        this._queueActionShowInfoSelected = infoSelected;
        this._queueActionPreferSelected = preferSelected;
        this._queueActionPutBackSelected = putBackSelected;
        this._queueActionCancelSelected = cancelSelected;
        this._queueActionRemoveSelected = removeSelected;
        this._updateQueueSelectionActionState();
    }

    _runDownloadEnqueue(item, callback = null) {
        const folder = this.downloadFolder || "";
        const fileNameTemplate = this.downloadFileNameTemplate || "";
        this._setStatus(`in Warteschlange: ${item.title || "Eintrag"}`);
        const infoFile = this.downloadInfoFile === true;
        this._runHelper([
            "download-enqueue",
            ...this._entryArgs(item),
            `--folder=${folder}`,
            `--download-file-name-template=${fileNameTemplate}`,
            `--info-file=${infoFile ? "true" : "false"}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`queue-enqueue fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                if (callback) {
                    callback(false, 0);
                }
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("queue-enqueue: unerwartete Antwort");
                    if (callback) {
                        callback(false, 0);
                    }
                    return;
                }
                if (callback) {
                    callback(true, 1);
                } else {
                    this._setStatus("in Warteschlange gespeichert");
                    this._runQueueList();
                }
            } catch (error) {
                this._setStatus(`queue-enqueue ungültige Antwort: ${error.message}`);
                if (callback) {
                    callback(false, 0);
                }
            }
        });
    }

    _runQueueList(resetPlacedBack = false) {
        const args = ["download-list"];
        if (resetPlacedBack === true) {
            args.push("--reset-placed-back");
        }
        this._runHelper(args, (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-list fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                this._renderQueue(payload.results || []);
            } catch (error) {
                this._setStatus(`download-list ungültige Antwort: ${error.message}`);
            }
        }, { channel: "queue", replace: true });
    }

    _runDownloadErrorList(updateStatus = true) {
        this._runHelper([
            "download-error-list"
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-error-list fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-error-list: unerwartete Antwort");
                    return;
                }
                this._renderDownloadErrors(payload.results || []);
                if (updateStatus) {
                    this._setStatus(`Downloadfehler: ${payload.count || 0}`);
                }
            } catch (error) {
                this._setStatus(`download-error-list ungültige Antwort: ${error.message}`);
            }
        }, { channel: "download-errors", replace: true });
    }

    _runDownloadErrorClear() {
        this._runHelper([
            "download-error-clear"
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-error-clear fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-error-clear: unerwartete Antwort");
                    return;
                }
                this._renderDownloadErrors([]);
                this._setStatus(`Downloadfehler gelöscht: ${payload.removed || 0}`);
            } catch (error) {
                this._setStatus(`download-error-clear ungültige Antwort: ${error.message}`);
            }
        });
    }

    _maybeShowDownloadErrors() {
        if (this.downloadDialogErrorShow === true) {
            this._runDownloadErrorList(false);
        }
    }

    _disableAutomaticDownloadErrorDisplay() {
        if (!this.settings) {
            this._setStatus("Automatische Downloadfehler-Anzeige nicht änderbar");
            return;
        }
        this.downloadDialogErrorShow = false;
        this.settings.setValue("download-dialog-error-show", false);
        this._setStatus("Downloadfehler werden weiter protokolliert, aber nicht mehr automatisch angezeigt");
        this._renderDownloadErrors(this._downloadErrorItemsCache);
    }

    _renderDownloadErrors(items) {
        if (!this._downloadErrorSection) {
            return;
        }

        const entries = Array.isArray(items) ? items : [];
        const visibleEntries = entries.slice(0, 10);
        this._downloadErrorItemsCache = visibleEntries;
        this._ensureDownloadErrorPool();
        const hasEntries = visibleEntries.length > 0;
        this._downloadErrorHeadingItem.actor.show();
        this._downloadErrorEmptyItem.actor[hasEntries ? "hide" : "show"]();
        this._downloadErrorClearItem.actor[hasEntries ? "show" : "hide"]();
        this._downloadErrorDisableItem.actor[hasEntries && this.downloadDialogErrorShow === true ? "show" : "hide"]();
        for (let index = 0; index < this._downloadErrorRows.length; index += 1) {
            const row = this._downloadErrorRows[index];
            const item = visibleEntries[index];
            if (!item) {
                this._hidePooledSubmenuRow(row);
                continue;
            }
            row._atcinnaData = item;
            const title = item.title || "Eintrag";
            const errorText = item.error || item.error_stream || "unbekannter Fehler";
            row.label.text = `${this._shortText(title, 48)}: ${this._shortText(errorText, 88)}`;
            row.actor.show();
            if (row.menu.isOpen) {
                this._hydrateDownloadErrorRow(row);
            }
        }
    }

    _ensureDownloadErrorPool() {
        if (this._downloadErrorHeadingItem) {
            return;
        }
        this._downloadErrorHeadingItem = this._createSectionHeading(this._downloadErrorSection, "Downloadfehler");
        this._downloadErrorEmptyItem = this._createSectionStatus(this._downloadErrorSection, "Keine Fehler");
        for (let index = 0; index < 10; index += 1) {
            const row = new PopupMenu.PopupSubMenuMenuItem("");
            row._atcinnaData = null;
            row._atcinnaFingerprint = "";
            row.actor.hide();
            row.menu.connect("open-state-changed", (_menu, isOpen) => {
                if (isOpen && !this._removed) {
                    this._hydrateDownloadErrorRow(row);
                }
            });
            this._downloadErrorSection.addMenuItem(row);
            this._downloadErrorRows.push(row);
        }
        this._downloadErrorClearItem = new PopupMenu.PopupMenuItem("Downloadfehler löschen");
        this._downloadErrorClearItem.connect("activate", () => this._runDownloadErrorClear());
        this._downloadErrorSection.addMenuItem(this._downloadErrorClearItem);
        this._downloadErrorDisableItem = new PopupMenu.PopupMenuItem("Downloadfehler nicht mehr automatisch anzeigen");
        this._downloadErrorDisableItem.connect("activate", () => this._disableAutomaticDownloadErrorDisplay());
        this._downloadErrorSection.addMenuItem(this._downloadErrorDisableItem);
    }

    _hydrateDownloadErrorRow(row) {
        const item = row._atcinnaData;
        if (!item) {
            return;
        }
        const fingerprint = JSON.stringify(item);
        if (row._atcinnaFingerprint === fingerprint) {
            return;
        }
        const details = [
            ["Titel", item.title || "Eintrag"],
            ["Fehler", item.error || item.error_stream || "unbekannter Fehler"],
            ["Programmausgabe", item.error_stream],
            ["URL", item.url],
            ["Datei", item.file],
        ];
        if (!row._atcinnaDetailRows) {
            row._atcinnaDetailRows = [];
            for (const [label] of details) {
                const detailRow = new PopupMenu.PopupMenuItem("");
                detailRow.actor.reactive = false;
                row.menu.addMenuItem(detailRow);
                row._atcinnaDetailRows.push({ label, item: detailRow });
            }
        }
        for (let index = 0; index < row._atcinnaDetailRows.length; index += 1) {
            const detail = row._atcinnaDetailRows[index];
            const value = details[index][1];
            detail.item.label.text = `${detail.label}: ${this._shortText(value || "")}`;
            detail.item.actor[value ? "show" : "hide"]();
        }
        row._atcinnaFingerprint = fingerprint;
    }

    _runQueueRunNext() {
        this._setStatus("starte nächsten Download");
        this._runHelper([
            "download-run-next"
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-run-next fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                this._notifyDownloadResult("Download", "error", stderr || "unbekannter Fehler");
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-run-next: unerwartete Antwort");
                    return;
                }
                if (payload.state === "empty") {
                    this._setStatus("warteschlange leer");
                    return;
                }
                if (payload.result && payload.result.path) {
                    this._setStatus(`gespeichert: ${payload.result.path}`);
                    this._notifyDownloadResult("Download", "finished", payload.result.path);
                } else if (payload.result && payload.result.status === "error") {
                    this._setStatus(`download fehlgeschlagen: ${payload.result.error}`);
                    this._notifyDownloadResult("Download", "error", payload.result.error || "unbekannter Fehler");
                    this._maybeShowDownloadErrors();
                } else {
                    this._setStatus("download abgeschlossen");
                    this._notifyDownloadResult("Download", "finished", "erfolgreich abgeschlossen");
                }
                this._runQueueList();
            } catch (error) {
                this._setStatus(`download-run-next ungültige Antwort: ${error.message}`);
            }
        });
    }

    _runQueueRunItem(item) {
        const callback = arguments.length > 1 ? arguments[1] : null;
        const restart = arguments.length > 2 ? arguments[2] : false;
        const url = this._normalizeQueueItemUrl(item);
        if (!url) {
            this._setStatus("Download starten fehlgeschlagen: keine URL");
            if (callback) {
                callback(false, 0);
            }
            return;
        }

        const title = item && item.title ? item.title : "Eintrag";
        this._setStatus(`starte Download: ${title}`);
        const args = [
            "download-run",
            `--url=${url}`
        ];
        if (restart) {
            args.push("--restart");
        }
        this._runHelper(args, (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-run fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                this._notifyDownloadResult(title, "error", stderr || "unbekannter Fehler");
                if (callback) {
                    callback(false, 0);
                }
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-run: unerwartete Antwort");
                    if (callback) {
                        callback(false, 0);
                    }
                    return;
                }
                if (payload.state === "not-found") {
                    this._setStatus("Download nicht in der Warteschlange");
                    if (callback) {
                        callback(true, 0);
                    } else {
                        this._runQueueList();
                    }
                    return;
                }
                if (payload.state === "not-queued") {
                    this._setStatus("Download ist nicht wartend");
                    if (callback) {
                        callback(true, 0);
                    } else {
                        this._runQueueList();
                    }
                    return;
                }
                if (payload.result && payload.result.path) {
                    this._setStatus(`gespeichert: ${payload.result.path}`);
                    this._notifyDownloadResult(title, "finished", payload.result.path);
                } else if (payload.result && payload.result.status === "error") {
                    this._setStatus(`download fehlgeschlagen: ${payload.result.error || "unbekannter Fehler"}`);
                    this._notifyDownloadResult(title, "error", payload.result.error || "unbekannter Fehler");
                    this._maybeShowDownloadErrors();
                } else {
                    this._setStatus("download abgeschlossen");
                    this._notifyDownloadResult(title, "finished", "erfolgreich abgeschlossen");
                }
                if (callback) {
                    callback(true, payload.result ? 1 : 0);
                } else {
                    this._runQueueList();
                }
            } catch (error) {
                this._setStatus(`download-run ungültige Antwort: ${error.message}`);
                if (callback) {
                    callback(false, 0);
                }
            }
        });
    }

    _runQueueRunAll() {
        let remaining = 100;
        let finishedCount = 0;
        let errorCount = 0;

        const runQueued = () => {
            if (remaining <= 0) {
                this._setStatus(`Alle Downloads gestartet: erledigt ${finishedCount}, Fehler ${errorCount} (Limit erreicht)`);
                this._notifyDownloadRunAllSummary(finishedCount, errorCount);
                if (errorCount > 0) {
                    this._maybeShowDownloadErrors();
                }
                this._runQueueList();
                return;
            }

            this._runHelper([
                "download-run-next"
            ], (status, stdout, stderr) => {
                if (status !== CMD_SUCCESS) {
                    this._setStatus(`download-run-next fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                    this._notifyDownloadRunAllSummary(finishedCount, errorCount);
                    this._runQueueList();
                    return;
                }

                try {
                    const payload = JSON.parse(stdout || "{}");
                    if (payload.status !== "ok") {
                        this._setStatus("download-run-next: unerwartete Antwort");
                        this._notifyDownloadRunAllSummary(finishedCount, errorCount);
                        this._runQueueList();
                        return;
                    }

                    if (payload.state === "empty") {
                        this._setStatus(`Alle Downloads abgearbeitet: erledigt ${finishedCount}, Fehler ${errorCount}`);
                        this._notifyDownloadRunAllSummary(finishedCount, errorCount);
                        if (errorCount > 0) {
                            this._maybeShowDownloadErrors();
                        }
                        this._runQueueList();
                        return;
                    }

                    if (payload.result && (payload.result.status === "finished" || payload.result.path)) {
                        finishedCount += 1;
                    } else if (payload.result && payload.result.status === "error") {
                        errorCount += 1;
                    } else if (!payload.result && payload.state !== "empty") {
                        errorCount += 1;
                    }

                    remaining -= 1;
                    runQueued();
                } catch (error) {
                    this._setStatus(`download-run-next ungültige Antwort: ${error.message}`);
                    this._notifyDownloadRunAllSummary(finishedCount, errorCount);
                    this._runQueueList();
                }
            });
        };

        this._setStatus("starte alle Downloads");
        runQueued();
    }

    _runQueueCancelItem(item) {
        const url = this._normalizeQueueItemUrl(item);
        const callback = arguments.length > 1 ? arguments[1] : null;
        if (!url) {
            this._setStatus("Download stoppen fehlgeschlagen: keine URL");
            if (callback) {
                callback(false, 0);
            }
            return;
        }
        this._setStatus(`storniere Download: ${item.title || "Eintrag"}`);
        this._runHelper([
            "download-cancel",
            `--url=${url}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-cancel fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                if (callback) {
                    callback(false, 0);
                }
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-cancel: unerwartete Antwort");
                    if (callback) {
                        callback(false, 0);
                    }
                    return;
                }
                if (callback) {
                    callback(true, payload.changed || 0);
                }
                if (payload.changed === 0 && payload.running_blocks > 0) {
                    this._setStatus("läuft: Eintrag ist bereits inaktiv");
                } else if (payload.changed === 0) {
                    this._setStatus("nichts geändert");
                } else if (payload.changed >= 1) {
                    this._setStatus(`Download gestoppt: ${payload.changed}`);
                } else {
                    this._setStatus("Download wurde abgeschlossen oder nicht aktiv");
                }
                if (!callback) {
                    this._runQueueList();
                }
            } catch (error) {
                this._setStatus(`download-cancel ungültige Antwort: ${error.message}`);
                if (callback) {
                    callback(false, 0);
                }
            }
        });
    }

    _runQueueCancelAll() {
        this._setStatus("stoppe Warteschlange");
        this._runHelper([
            "download-cancel",
            "--all"
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-cancel fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            this._runQueueList();
        });
    }

    _runQueueCancelQueued() {
        this._setStatus("stoppe wartende Downloads");
        this._runHelper([
            "download-cancel",
            "--queued-only"
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-cancel fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-cancel: unerwartete Antwort");
                    return;
                }
                this._setStatus(`wartende Downloads gestoppt: ${payload.changed || 0}`);
                this._runQueueList();
            } catch (error) {
                this._setStatus(`download-cancel ungültige Antwort: ${error.message}`);
            }
        });
    }

    _runQueueClear() {
        this._setStatus("entferne erledigte Downloads");
        this._runHelper([
            "download-clear"
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-clear fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            this._runQueueList();
        });
    }

    _renderQueue(items) {
        if (!this._queueListSection) {
            return;
        }

        const entries = Array.isArray(items) ? items : [];
        const visibleEntries = entries.slice(0, 20);
        const visibleKeys = new Set(visibleEntries.map((item) => this._queueItemKey(item)).filter(Boolean));
        this._queueSelectionItems = new Set(
            Array.from(this._queueSelectionItems).filter((key) => visibleKeys.has(key))
        );
        this._queueItemsCache = visibleEntries;

        if (!entries.length) {
            this._hideUnusedQueueRows(0);
            this._ensureQueueEmptyItem();
            this._queueEmptyItem.actor.show();
            this._updateQueueSelectionActionState();
            return;
        }

        if (this._queueEmptyItem) {
            this._queueEmptyItem.actor.hide();
        }
        while (this._queueRows.length < visibleEntries.length) {
            this._queueRows.push(this._createQueueRow());
        }
        for (let index = 0; index < visibleEntries.length; index += 1) {
            this._updateQueueRow(this._queueRows[index], visibleEntries[index]);
        }
        this._hideUnusedQueueRows(visibleEntries.length);
        this._updateQueueSelectionActionState();
    }

    _ensureQueueEmptyItem() {
        if (this._queueEmptyItem) {
            return;
        }
        this._queueEmptyItem = new PopupMenu.PopupMenuItem("keine Einträge in Warteschlange");
        this._queueEmptyItem.actor.reactive = false;
        this._queueListSection.addMenuItem(this._queueEmptyItem);
    }

    _hideUnusedQueueRows(startIndex) {
        for (let index = startIndex; index < this._queueRows.length; index += 1) {
            const row = this._queueRows[index];
            this._hidePooledSubmenuRow(row);
        }
    }

    _createQueueRow() {
        const row = new PopupMenu.PopupSubMenuMenuItem("");
        row._atcinnaData = null;
        row._atcinnaFingerprint = "";
        row.actor.hide();
        row.menu.connect("open-state-changed", (_menu, isOpen) => {
            if (isOpen && !this._removed) {
                this._hydrateQueueRow(row);
            }
        });
        this._queueListSection.addMenuItem(row);
        return row;
    }

    _updateQueueRow(row, item) {
        const safeItem = item || {};
        row._atcinnaData = safeItem;
        const status = safeItem.status || "queued";
        const title = safeItem.title || "Eintrag";
        const subtitle = status === "finished" && safeItem.path ? ` — ${safeItem.path}` : "";
        const queueKey = this._queueItemKey(safeItem);
        const selectionMark = queueKey && this._queueSelectionItems.has(queueKey) ? "[x]" : "[ ]";
        row.label.text = `${selectionMark} ${title} (${status})${subtitle}`;
        row.actor.show();
        if (row.menu.isOpen) {
            this._hydrateQueueRow(row);
        }
    }

    _initializeQueueRowActions(row) {
        if (row._atcinnaQueueActions) {
            return row._atcinnaQueueActions;
        }
        const item = this._rowDataProxy(row);
        const toggleSelection = new PopupMenu.PopupMenuItem("Auswahl umschalten");
        toggleSelection.connect("activate", () => this._runQueueToggleSelection(row._atcinnaData));
        row.menu.addMenuItem(toggleSelection);

        const queueEntrySelectAll = new PopupMenu.PopupMenuItem("Alles auswählen");
        queueEntrySelectAll.connect("activate", () => this._runQueueSelectAll());
        row.menu.addMenuItem(queueEntrySelectAll);

        const queueEntryInvertSelection = new PopupMenu.PopupMenuItem("Auswahl umkehren");
        queueEntryInvertSelection.connect("activate", () => this._runQueueInvertSelection());
        row.menu.addMenuItem(queueEntryInvertSelection);

        const queueEntryResetSelection = new PopupMenu.PopupMenuItem("Tabelle zurücksetzen");
        queueEntryResetSelection.connect("activate", () => this._runQueueResetSelection());
        row.menu.addMenuItem(queueEntryResetSelection);

        const run = new PopupMenu.PopupMenuItem("Download starten");
        run.connect("activate", () => {
            const current = row._atcinnaData;
            if (!current) {
                return;
            }
            const currentStatus = current.status || "queued";
            if ((currentStatus !== "queued" && currentStatus !== "error" && currentStatus !== "cancelled") || current.placed_back) {
                return;
            }
            this._runQueueRunItem(current, null, currentStatus === "error" || currentStatus === "cancelled");
        });
        row.menu.addMenuItem(run);

        const edit = new PopupMenu.PopupMenuItem("Download ändern");
        edit.connect("activate", () => {
            const current = row._atcinnaData;
            if (current && (current.status || "queued") !== "running") {
                this._runQueueEditDialog(current);
            }
        });
        row.menu.addMenuItem(edit);

        const cancel = new PopupMenu.PopupMenuItem("Download stoppen");
        cancel.connect("activate", () => this._runQueueCancelItem(row._atcinnaData));
        row.menu.addMenuItem(cancel);

        const website = this._addWebsiteAction(row.menu, item);
        this._addInfoAction(row.menu, item);
        this._addFilterActions(row.menu, item);
        this._addMetadataCopyActions(row.menu, item);
        this._addHistoryActions(row.menu, item);
        this._addBlacklistActions(row.menu, item);

        const play = new PopupMenu.PopupMenuItem("Audio (URL) abspielen");
        play.connect("activate", () => this._playItem(row._atcinnaData));
        row.menu.addMenuItem(play);

        const copy = new PopupMenu.PopupMenuItem("Download (URL) kopieren");
        copy.connect("activate", () => this._copyQueueUrl(row._atcinnaData));
        row.menu.addMenuItem(copy);

        const queueStoredActions = new PopupMenu.PopupSubMenuMenuItem("Gespeicherte Audios");
        const openFile = new PopupMenu.PopupMenuItem("Gespeichertes Audio (Datei) abspielen");
        openFile.connect("activate", () => this._openQueueFile(row._atcinnaData));
        queueStoredActions.menu.addMenuItem(openFile);
        const trashFile = new PopupMenu.PopupMenuItem("Gespeichertes Audio (Datei) löschen");
        trashFile.connect("activate", () => {
            const current = row._atcinnaData;
            if (current && (current.status || "queued") !== "running") {
                this._runQueueTrashFile(current);
            }
        });
        queueStoredActions.menu.addMenuItem(trashFile);
        const openFolder = new PopupMenu.PopupMenuItem("Zielordner öffnen");
        openFolder.connect("activate", () => this._openQueuePathFolder(row._atcinnaData));
        queueStoredActions.menu.addMenuItem(openFolder);
        row.menu.addMenuItem(queueStoredActions);

        const queueDownloadActions = new PopupMenu.PopupSubMenuMenuItem("Downloads");
        const remove = new PopupMenu.PopupMenuItem("Downloads aus Liste entfernen");
        remove.connect("activate", () => this._runQueueRemove(row._atcinnaData));
        queueDownloadActions.menu.addMenuItem(remove);
        const prefer = new PopupMenu.PopupMenuItem("Downloads vorziehen");
        prefer.connect("activate", () => this._runQueuePrefer(row._atcinnaData));
        queueDownloadActions.menu.addMenuItem(prefer);
        const putBack = new PopupMenu.PopupMenuItem("Downloads zurückstellen");
        putBack.connect("activate", () => this._runQueuePutBack(row._atcinnaData));
        queueDownloadActions.menu.addMenuItem(putBack);
        row.menu.addMenuItem(queueDownloadActions);

        row._atcinnaQueueActions = { run, edit, trashFile, website };
        return row._atcinnaQueueActions;
    }

    _hydrateQueueRow(row) {
        const item = row._atcinnaData;
        if (!item) {
            return;
        }
        const fingerprint = JSON.stringify(item);
        if (row._atcinnaFingerprint === fingerprint) {
            return;
        }
        const status = item.status || "queued";
        const runAllowed = (status === "queued" || status === "error" || status === "cancelled") && !item.placed_back;
        const actions = this._initializeQueueRowActions(row);
        actions.run.setSensitive(runAllowed);
        actions.edit.label.text = status === "running" ? "Download läuft (nicht änderbar)" : "Download ändern";
        actions.edit.setSensitive(status !== "running");
        actions.trashFile.label.text = status === "running" ? "Download läuft (nicht löschbar)" : "Gespeichertes Audio (Datei) löschen";
        actions.trashFile.setSensitive(status !== "running");
        this._updateWebsiteAction(actions.website, item);
        row._atcinnaFingerprint = fingerprint;
    }

    _runQueueSelectAll() {
        const nextSelection = new Set();
        for (const item of this._queueItemsCache) {
            const key = this._queueItemKey(item);
            if (key) {
                nextSelection.add(key);
            }
        }
        this._queueSelectionItems = nextSelection;
        this._setStatus(`Warteschlange ausgewählt: ${this._queueSelectionItems.size}`);
        this._renderQueue(this._queueItemsCache);
    }

    _runQueueInvertSelection() {
        const nextSelection = new Set();
        for (const item of this._queueItemsCache) {
            const key = this._queueItemKey(item);
            if (!key) {
                continue;
            }
            if (!this._queueSelectionItems.has(key)) {
                nextSelection.add(key);
            }
        }
        this._queueSelectionItems = nextSelection;
        this._setStatus(`Auswahl umgekehrt: ${this._queueSelectionItems.size}`);
        this._renderQueue(this._queueItemsCache);
    }

    _runQueueResetSelection() {
        this._queueSelectionItems = new Set();
        this._setStatus("Tabelle zurückgesetzt");
        this._renderQueue(this._queueItemsCache);
    }

    _runQueueRunSelected() {
        this._runQueueBatchAction(
            "Downloads starten",
            this._getSelectedQueueItems(),
            (item, callback) => this._runQueueRunItem(item, callback, item.status === "error" || item.status === "cancelled")
        );
    }

    _runQueuePlaySelected() {
        const selectedItems = this._getSelectedQueueItems();
        if (!selectedItems.length) {
            this._setStatus("Audio (URL) abspielen: keine Auswahl");
            return;
        }
        this._playItem(selectedItems[0]);
    }

    _runQueueOpenStoredSelected() {
        const selectedItems = this._getSelectedQueueItems();
        if (!selectedItems.length) {
            this._setStatus("Gespeichertes Audio (Datei) abspielen: keine Auswahl");
            return;
        }
        this._openQueueFile(selectedItems[0]);
    }

    _runQueueEditSelected() {
        const selectedItems = this._getSelectedQueueItems();
        if (!selectedItems.length) {
            this._setStatus("Download ändern: keine Auswahl");
            return;
        }

        const first = selectedItems[0];
        if ((first.status || "queued") === "running") {
            this._setStatus("Download läuft (nicht änderbar)");
            return;
        }

        this._runQueueEditDialog(first);
    }

    _runQueueCopySelected() {
        const selectedItems = this._getSelectedQueueItems();
        if (!selectedItems.length) {
            this._setStatus("Download (URL) kopieren: keine Auswahl");
            return;
        }
        this._copyQueueUrl(selectedItems[0]);
    }

    _runQueueCopyGenreFirstSelected() {
        const selectedItems = this._getSelectedQueueItems();
        if (!selectedItems.length) {
            this._setStatus("Genre in die Zwischenablage kopieren: keine Auswahl");
            return;
        }
        this._copyToClipboard(selectedItems[0].genre, "Genre in die Zwischenablage kopieren");
    }

    _runQueueCopyTopicFirstSelected() {
        const selectedItems = this._getSelectedQueueItems();
        if (!selectedItems.length) {
            this._setStatus("Thema in die Zwischenablage kopieren: keine Auswahl");
            return;
        }
        this._copyToClipboard(selectedItems[0].topic, "Thema in die Zwischenablage kopieren");
    }

    _runQueueCopyTitleFirstSelected() {
        const selectedItems = this._getSelectedQueueItems();
        if (!selectedItems.length) {
            this._setStatus("Titel in die Zwischenablage kopieren: keine Auswahl");
            return;
        }
        this._copyToClipboard(selectedItems[0].title, "Titel in die Zwischenablage kopieren");
    }

    _runQueueShowInfoFirstSelected() {
        const selectedItems = this._getSelectedQueueItems();
        if (!selectedItems.length) {
            this._setStatus("Audioinformation anzeigen: keine Auswahl");
            return;
        }
        this._setInfoSection(selectedItems[0]);
    }

    _runQueuePreferSelected() {
        this._runQueueBatchAction(
            "Downloads vorziehen",
            this._getSelectedQueueItems(),
            (item, callback) => this._runQueuePrefer(item, callback)
        );
    }

    _runQueuePutBackSelected() {
        this._runQueueBatchAction(
            "Downloads zurückstellen",
            this._getSelectedQueueItems(),
            (item, callback) => this._runQueuePutBack(item, callback)
        );
    }

    _runQueueCancelSelected() {
        this._runQueueBatchAction(
            "Downloads stoppen",
            this._getSelectedQueueItems(),
            (item, callback) => this._runQueueCancelItem(item, callback)
        );
    }

    _runQueueRemoveSelected() {
        this._runQueueBatchAction(
            "Downloads aus Liste entfernen",
            this._getSelectedQueueItems(),
            (item, callback) => this._runQueueRemove(item, callback)
        );
    }

    _runQueueToggleSelection(item) {
        const key = this._queueItemKey(item);
        if (!key) {
            this._setStatus("Auswahl umschalten fehlgeschlagen: keine URL");
            return;
        }
        if (this._queueSelectionItems.has(key)) {
            this._queueSelectionItems.delete(key);
        } else {
            this._queueSelectionItems.add(key);
        }
        this._renderQueue(this._queueItemsCache);
    }

    _runQueueBatchAction(label, items, action) {
        if (!Array.isArray(items) || !items.length) {
            this._setStatus(`${label}: keine Auswahl`);
            return;
        }

        let changed = 0;
        let failed = 0;
        const runNext = () => {
            if (!items.length) {
                this._runQueueList();
                if (changed > 0) {
                    this._setStatus(`${label}: ${changed}`);
                } else if (failed > 0) {
                    this._setStatus(`${label}: ${failed} fehlgeschlagen`);
                } else {
                    this._setStatus(`${label}: keine Änderung`);
                }
                return;
            }

            const item = items.shift();
            action(item, (result, value) => {
                if (result) {
                    const numericValue = Number(value);
                    changed += (Number.isFinite(numericValue) ? numericValue : 0);
                } else {
                    failed += 1;
                }
                runNext();
            });
        };

        this._setStatus(`${label}: ${items.length}`);
        runNext();
    }

    _getSelectedQueueItems() {
        if (!this._queueItemsCache.length) {
            return [];
        }
        return this._queueItemsCache
            .filter((item) => {
                const key = this._queueItemKey(item);
                return key && this._queueSelectionItems.has(key);
            })
            .slice(0, 20);
    }

    _queueItemKey(item) {
        const url = this._normalizeQueueItemUrl(item);
        if (url) {
            return `url:${url}`;
        }
        return "";
    }

    _updateQueueSelectionActionState() {
        const selectableCount = this._queueItemsCache.filter((item) => this._queueItemKey(item)).length;
        const visibleSelectionCount = this._queueItemsCache.filter((item) => this._queueSelectionItems.has(this._queueItemKey(item))).length;
        const hasSelection = visibleSelectionCount > 0;
        if (this._queueActionSelectAll) {
            this._queueActionSelectAll.setSensitive(selectableCount > 0);
        }
        if (this._queueActionInvertSelection) {
            this._queueActionInvertSelection.setSensitive(selectableCount > 0);
        }
        if (this._queueActionResetSelection) {
            this._queueActionResetSelection.setSensitive(hasSelection);
        }
        if (this._queueActionRunSelected) {
            this._queueActionRunSelected.setSensitive(hasSelection);
        }
        if (this._queueActionPlaySelected) {
            this._queueActionPlaySelected.setSensitive(hasSelection);
        }
        if (this._queueActionPlayStoredSelected) {
            this._queueActionPlayStoredSelected.setSensitive(hasSelection);
        }
        if (this._queueActionEditSelected) {
            this._queueActionEditSelected.setSensitive(hasSelection);
        }
        if (this._queueActionCopySelected) {
            this._queueActionCopySelected.setSensitive(hasSelection);
        }
        if (this._queueActionCopyGenreSelected) {
            this._queueActionCopyGenreSelected.setSensitive(hasSelection);
        }
        if (this._queueActionCopyTopicSelected) {
            this._queueActionCopyTopicSelected.setSensitive(hasSelection);
        }
        if (this._queueActionCopyTitleSelected) {
            this._queueActionCopyTitleSelected.setSensitive(hasSelection);
        }
        if (this._queueActionShowInfoSelected) {
            this._queueActionShowInfoSelected.setSensitive(hasSelection);
        }
        if (this._queueActionPreferSelected) {
            this._queueActionPreferSelected.setSensitive(hasSelection);
        }
        if (this._queueActionPutBackSelected) {
            this._queueActionPutBackSelected.setSensitive(hasSelection);
        }
        if (this._queueActionCancelSelected) {
            this._queueActionCancelSelected.setSensitive(hasSelection);
        }
        if (this._queueActionRemoveSelected) {
            this._queueActionRemoveSelected.setSensitive(hasSelection);
        }
    }

    _runQueueUndo() {
        this._setStatus("stelle gelöschte Einträge wieder her");
        this._runHelper([
            "download-undo"
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-undo fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-undo: unerwartete Antwort");
                    return;
                }
                if (payload.restored === 0) {
                    this._setStatus("nichts zum Wiederherstellen");
                } else {
                    this._setStatus(`wiederhergestellt: ${payload.restored}`);
                }
                this._runQueueList();
            } catch (error) {
                this._setStatus(`download-undo ungültige Antwort: ${error.message}`);
            }
        });
    }

    _runQueueEditDialog(item) {
        if (this._removed) {
            return;
        }
        const url = this._normalizeQueueItemUrl(item);
        if (!url) {
            this._setStatus("Download ändern fehlgeschlagen: keine URL");
            return;
        }
        if (!GLib.file_test(this._queueEditDialogPath, GLib.FileTest.EXISTS | GLib.FileTest.IS_EXECUTABLE)) {
            this._setStatus("Editierdialog nicht verfügbar: Script fehlt");
            return;
        }

        const args = [
            this._queueEditDialogPath,
            `--url=${url}`,
            `--title=${item.title || ""}`,
            `--folder=${item.folder || ""}`,
            `--sender=${item.sender || ""}`,
            `--genre=${item.genre || ""}`,
            `--topic=${item.topic || ""}`,
            `--date=${item.date || ""}`,
            `--time=${item.time || ""}`,
            `--duration=${item.duration || ""}`,
            `--description=${item.description || ""}`,
            `--website=${item.website || ""}`,
            `--download-file-name=${item.download_file_name || ""}`,
            `--download-file-name-template=${item.download_file_name_template || this.downloadFileNameTemplate || ""}`,
            `--info-file=${item.info_file === true ? "true" : "false"}`,
            "--start-now=false",
        ];

        this._setStatus(`ändere Download: ${item.title || "Eintrag"}`);
        this._runOwnedProcess(
            args,
            Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            (exitStatus, stdout, stderr) => {
                if (exitStatus !== CMD_SUCCESS) {
                    this._setStatus(`Download bearbeiten fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                    this._runQueueList();
                    return;
                }

                let payload = {};
                if (stdout && stdout.trim().startsWith("{")) {
                    try {
                        payload = JSON.parse(stdout);
                    } catch (error) {
                        this._setStatus(`Antwort ungültig: ${error.message}`);
                    }
                }
                if (payload.status && payload.status !== "ok") {
                    this._setStatus(`Download bearbeiten: ${payload.message || "unbekannter Fehler"}`);
                    return;
                }
                if (payload.cancelled) {
                    this._setStatus("Download ändern abgebrochen");
                    this._runQueueList();
                    return;
                }
                if (payload.updated === 0 && payload.running_blocks > 0) {
                    this._setStatus("laufender Download kann nicht geändert werden");
                } else if (payload.updated === 0) {
                    this._setStatus("keine Änderung");
                } else {
                    this._setStatus(`Download aktualisiert: ${payload.updated}`);
                    if (payload.start_now === true && payload.updated > 0) {
                        this._runQueueRunItem(item);
                        return;
                    }
                }
                this._runQueueList();
            },
            { channel: "queue-dialog", replace: true }
        );
    }

    _runQueueRemove(item) {
        const url = this._normalizeQueueItemUrl(item);
        const callback = arguments.length > 1 ? arguments[1] : null;
        if (!url) {
            this._setStatus("queue-remove fehlgeschlagen: keine URL");
            if (callback) {
                callback(false, 0);
            }
            return;
        }
        this._setStatus(`entferne aus Warteschlange: ${item.title || "Eintrag"}`);
        this._runHelper([
            "download-remove",
            `--url=${url}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-remove fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                if (callback) {
                    callback(false, 0);
                }
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-remove: unerwartete Antwort");
                    if (callback) {
                        callback(false, 0);
                    }
                    return;
                }
                if (payload.removed === 0 && payload.running_blocks > 0) {
                    this._setStatus("laufender Download wird nicht entfernt");
                } else if (payload.removed === 0) {
                    this._setStatus("nichts entfernt");
                } else {
                    this._setStatus(`entfernt: ${payload.removed}`);
                }
                if (callback) {
                    callback(true, payload.removed || 0);
                } else {
                    this._runQueueList();
                }
            } catch (error) {
                this._setStatus(`download-remove ungültige Antwort: ${error.message}`);
                if (callback) {
                    callback(false, 0);
                }
            }
        });
    }

    _runQueuePrefer(item) {
        const callback = arguments.length > 1 ? arguments[1] : null;
        const url = this._normalizeQueueItemUrl(item);
        if (!url) {
            this._setStatus("queue-prefer fehlgeschlagen: keine URL");
            if (callback) {
                callback(false, 0);
            }
            return;
        }
        const title = item && item.title ? item.title : "Eintrag";
        this._setStatus(`ziehe vor: ${title}`);
        this._runHelper([
            "download-prefer",
            `--url=${url}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-prefer fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                if (callback) {
                    callback(false, 0);
                }
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-prefer: unerwartete Antwort");
                    if (callback) {
                        callback(false, 0);
                    }
                    return;
                }
                if (!payload.moved) {
                    this._setStatus("Eintrag konnte nicht vorgezogen werden");
                }
                if (callback) {
                    callback(true, payload.moved ? 1 : 0);
                } else {
                    this._runQueueList();
                }
            } catch (error) {
                this._setStatus(`download-prefer ungültige Antwort: ${error.message}`);
                if (callback) {
                    callback(false, 0);
                }
            }
        });
    }

    _runQueuePutBack(item) {
        const callback = arguments.length > 1 ? arguments[1] : null;
        const url = this._normalizeQueueItemUrl(item);
        if (!url) {
            this._setStatus("queue-put-back fehlgeschlagen: keine URL");
            if (callback) {
                callback(false, 0);
            }
            return;
        }
        const title = item && item.title ? item.title : "Eintrag";
        this._setStatus(`stelle zurück: ${title}`);
        this._runHelper([
            "download-put-back",
            `--url=${url}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-put-back fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                if (callback) {
                    callback(false, 0);
                }
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-put-back: unerwartete Antwort");
                    if (callback) {
                        callback(false, 0);
                    }
                    return;
                }
                if (!payload.moved) {
                    this._setStatus("Eintrag konnte nicht zurückgestellt werden");
                }
                if (callback) {
                    callback(true, payload.moved ? 1 : 0);
                } else {
                    this._runQueueList();
                }
            } catch (error) {
                this._setStatus(`download-put-back ungültige Antwort: ${error.message}`);
                if (callback) {
                    callback(false, 0);
                }
            }
        });
    }

    _copyQueueUrl(item) {
        const url = this._normalizeQueueItemUrl(item);
        if (!url) {
            this._setStatus("Download (URL) kopieren: kein Wert");
            return;
        }

        this._copyToClipboard(url, "Download (URL) kopieren");
    }

    _normalizeQueueItemUrl(item) {
        const raw = item && item.url ? item.url : "";
        const trimmed = `${raw}`.trim();
        if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
            return "";
        }
        return trimmed;
    }

    _openQueuePathFolder(item) {
        const folderCandidate = this._queueFolderCandidate(item);
        if (!folderCandidate) {
            this._setStatus("Ordner öffnen fehlgeschlagen: kein Pfad gespeichert");
            return;
        }
        if (folderCandidate.includes("\u0000")) {
            this._setStatus("Ordner öffnen fehlgeschlagen: ungültiger Pfad");
            return;
        }
        if (!GLib.path_is_absolute(folderCandidate)) {
            this._setStatus("Ordner öffnen fehlgeschlagen: kein absoluter Pfad");
            return;
        }

        let folderToOpen = folderCandidate;
        try {
            const target = Gio.File.new_for_path(folderCandidate);
            if (!target.query_exists(null)) {
                this._setStatus("Ordner öffnen fehlgeschlagen: Pfad existiert nicht");
                return;
            }
            const fileInfo = target.query_info("standard::type", Gio.FileQueryInfoFlags.NONE, null);
            if (!fileInfo) {
                this._setStatus("Ordner öffnen fehlgeschlagen: Ziel nicht prüfbar");
                return;
            }
            const type = fileInfo.get_file_type();
            if (type === Gio.FileType.DIRECTORY) {
                folderToOpen = folderCandidate;
            } else {
                const parent = target.get_parent();
                if (!parent) {
                    this._setStatus("Ordner öffnen fehlgeschlagen: Datei ohne Elterndatei");
                    return;
                }
                if (!parent.query_exists(null)) {
                    this._setStatus("Ordner öffnen fehlgeschlagen: Elternordner fehlt");
                    return;
                }
                folderToOpen = parent.get_path() || folderCandidate;
            }

            const fileTarget = Gio.File.new_for_path(folderToOpen);
            if (!GLib.file_test(fileTarget.get_path(), GLib.FileTest.IS_DIR)) {
                this._setStatus("Ordner öffnen fehlgeschlagen: kein gültiges Verzeichnis");
                return;
            }
        } catch (error) {
            this._setStatus(`Ordner öffnen fehlgeschlagen: ${error.message}`);
            return;
        }

        this._setStatus(`öffne Ordner: ${folderToOpen}`);
        Util.spawn(["xdg-open", folderToOpen]);
    }

    _openQueueFile(item) {
        const pathValue = item && item.path ? `${item.path}`.trim() : "";
        if (!pathValue) {
            this._setStatus("Datei öffnen fehlgeschlagen: kein Pfad gespeichert");
            return;
        }
        if (pathValue.includes("\u0000") || !GLib.path_is_absolute(pathValue)) {
            this._setStatus("Datei öffnen fehlgeschlagen: ungültiger Pfad");
            return;
        }

        try {
            const fileTarget = Gio.File.new_for_path(pathValue);
            if (!fileTarget.query_exists(null)) {
                this._setStatus("Datei öffnen fehlgeschlagen: Datei nicht vorhanden");
                return;
            }
            const fileInfo = fileTarget.query_info("standard::type", Gio.FileQueryInfoFlags.NONE, null);
            if (!fileInfo) {
                this._setStatus("Datei öffnen fehlgeschlagen: Ziel nicht prüfbar");
                return;
            }
            if (fileInfo.get_file_type() !== Gio.FileType.REGULAR) {
                this._setStatus("Datei öffnen fehlgeschlagen: kein regulärer File-Typ");
                return;
            }
        } catch (error) {
            this._setStatus(`Datei öffnen fehlgeschlagen: ${error.message}`);
            return;
        }

        this._setStatus(`spiele Datei ab: ${pathValue}`);
        Util.spawn(["xdg-open", pathValue]);
    }

    _runQueueTrashFile(item) {
        const url = this._normalizeQueueItemUrl(item);
        if (!url) {
            this._setStatus("Datei löschen fehlgeschlagen: keine URL");
            return;
        }

        this._setStatus(`lösche gespeicherte Datei: ${item.title || "Eintrag"}`);
        this._runHelper([
            "download-trash-file",
            `--url=${url}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download-trash-file fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            try {
                const payload = JSON.parse(stdout || "{}");
                if (payload.status !== "ok") {
                    this._setStatus("download-trash-file: unerwartete Antwort");
                    return;
                }
                if (!payload.trashed) {
                    this._setStatus("Datei konnte nicht gelöscht werden");
                    return;
                }
                this._setStatus("Datei in den Papierkorb verschoben");
                this._runQueueList();
            } catch (error) {
                this._setStatus(`download-trash-file ungültige Antwort: ${error.message}`);
            }
        });
    }

    _queueFolderCandidate(item) {
        const pathValue = item && item.path ? `${item.path}`.trim() : "";
        if (pathValue) {
            return pathValue;
        }
        const folderValue = item && item.folder ? `${item.folder}`.trim() : "";
        if (folderValue) {
            return folderValue;
        }
        return this._defaultDownloadFolder();
    }

    _defaultDownloadFolder() {
        try {
            const specialDownloads = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD);
            if (specialDownloads) {
                return specialDownloads;
            }
        } catch (error) {
            // Fall back below when the desktop does not expose the XDG user dir.
        }
        return GLib.build_filenamev([GLib.get_home_dir(), "Downloads"]);
    }

    _clearHistoryAndFavorites() {
        this._hidePlayablePool(this._historyRows, this._historyHeadingItem, this._historyEmptyItem);
        this._hidePlayablePool(this._bookmarkRows, this._bookmarkHeadingItem, this._bookmarkEmptyItem, this._bookmarkClearItem);
    }

    _renderHistory(items) {
        if (!this._historySection) {
            return;
        }
        if (!this._historyHeadingItem) {
            this._historyHeadingItem = this._createSectionHeading(this._historySection, "Zuletzt gespielt");
            this._historyEmptyItem = this._createSectionStatus(this._historySection, "keine Historie");
        }
        this._renderPlayablePool(this._historySection, this._historyRows, items, false);
        this._historyHeadingItem.actor.show();
        this._historyEmptyItem.actor[Array.isArray(items) && items.length ? "hide" : "show"]();
    }

    _renderBookmarks(items) {
        if (!this._favoritesSection) {
            return;
        }
        if (!this._bookmarkHeadingItem) {
            this._bookmarkHeadingItem = this._createSectionHeading(this._favoritesSection, "Bookmarks");
            this._bookmarkEmptyItem = this._createSectionStatus(this._favoritesSection, "keine Bookmarks");
            this._bookmarkClearItem = new PopupMenu.PopupMenuItem("Alle angelegten Bookmarks löschen");
            this._bookmarkClearItem.connect("activate", () => this._runBookmarkClear());
            this._favoritesSection.addMenuItem(this._bookmarkClearItem);
        }
        const hasEntries = Array.isArray(items) && items.length > 0;
        this._renderPlayablePool(this._favoritesSection, this._bookmarkRows, items, true);
        this._bookmarkHeadingItem.actor.show();
        this._bookmarkEmptyItem.actor[hasEntries ? "hide" : "show"]();
        this._bookmarkClearItem.actor[hasEntries ? "show" : "hide"]();
    }

    _createSectionHeading(section, label) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.actor.reactive = false;
        item.actor.add_style_class_name("atcinna-section-title");
        section.addMenuItem(item);
        return item;
    }

    _createSectionStatus(section, label) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.actor.reactive = false;
        item.actor.hide();
        section.addMenuItem(item);
        return item;
    }

    _hidePlayablePool(rows, heading, empty, action = null) {
        if (heading) {
            heading.actor.hide();
        }
        if (empty) {
            empty.actor.hide();
        }
        if (action) {
            action.actor.hide();
        }
        for (const row of rows) {
            this._hidePooledSubmenuRow(row);
        }
    }

    _renderPlayablePool(section, rows, items, withRemoveAction) {
        const entries = Array.isArray(items) ? items.slice(0, 5) : [];
        while (rows.length < entries.length) {
            const row = new PopupMenu.PopupSubMenuMenuItem("");
            row._atcinnaData = null;
            row._atcinnaFingerprint = "";
            row._atcinnaWithRemoveAction = withRemoveAction;
            row.actor.hide();
            row.menu.connect("open-state-changed", (_menu, isOpen) => {
                if (isOpen && !this._removed) {
                    this._hydratePlayableRow(row);
                }
            });
            section.addMenuItem(row);
            rows.push(row);
        }
        for (let index = 0; index < entries.length; index += 1) {
            const row = rows[index];
            const item = entries[index] || {};
            row._atcinnaData = item;
            const subtitle = [item.sender || "", item.genre || "", item.topic || ""].filter(Boolean).join(" · ");
            row.label.text = `${item.title || ""}${subtitle ? ` — ${subtitle}` : ""}`;
            row.actor.show();
            if (row.menu.isOpen) {
                this._hydratePlayableRow(row);
            }
        }
        for (let index = entries.length; index < rows.length; index += 1) {
            this._hidePooledSubmenuRow(rows[index]);
        }
    }

    _hydratePlayableRow(row) {
        const item = row._atcinnaData;
        if (!item) {
            return;
        }
        const fingerprint = JSON.stringify(item);
        if (row._atcinnaFingerprint === fingerprint) {
            return;
        }
        if (!row._atcinnaActionsInitialized) {
            const item = this._rowDataProxy(row);
            const play = new PopupMenu.PopupMenuItem("Abspielen");
            play.connect("activate", () => this._playItem(row._atcinnaData));
            row.menu.addMenuItem(play);
            const save = new PopupMenu.PopupMenuItem("Speichern");
            save.connect("activate", () => this._runDownloadEnqueue(row._atcinnaData));
            row.menu.addMenuItem(save);
            row._atcinnaWebsiteAction = this._addWebsiteAction(row.menu, item);
            this._addFilterActions(row.menu, item);
            this._addInfoAction(row.menu, item);
            this._addMetadataCopyActions(row.menu, item);
            this._addHistoryActions(row.menu, item);
            this._addBlacklistActions(row.menu, item);
            const remove = new PopupMenu.PopupMenuItem("Bookmarks löschen");
            remove.connect("activate", () => this._runBookmarkRemove(row._atcinnaData));
            row.menu.addMenuItem(remove);
            row._atcinnaActionsInitialized = true;
        }
        this._updateWebsiteAction(row._atcinnaWebsiteAction, item);
        row._atcinnaFingerprint = fingerprint;
    }

    _entryArgs(item) {
        return [
            `--title=${item.title || ""}`,
            `--sender=${item.sender || ""}`,
            `--genre=${item.genre || ""}`,
            `--topic=${item.topic || ""}`,
            `--date=${item.date || ""}`,
            `--time=${item.time || ""}`,
            `--duration=${item.duration || ""}`,
            `--description=${item.description || ""}`,
            `--url=${item.url || ""}`,
            `--website=${item.website || ""}`
        ];
    }

    _addInfoAction(menu, item) {
        const action = new PopupMenu.PopupMenuItem("Audioinformation anzeigen");
        action.connect("activate", () => this._setInfoSection(item));
        menu.addMenuItem(action);

        const filmInfo = new PopupMenu.PopupMenuItem("Filminformation anzeigen");
        filmInfo.connect("activate", () => this._setInfoSection(item));
        menu.addMenuItem(filmInfo);
    }

    _addMetadataCopyActions(menu, item) {
        this._addCopyFieldAction(menu, "Audio-URL kopieren", () => item.url);
        this._addCopyFieldAction(menu, "Titel in die Zwischenablage kopieren", () => item.title);
        this._addCopyFieldAction(menu, "Genre in die Zwischenablage kopieren", () => item.genre);
        this._addCopyFieldAction(menu, "Thema in die Zwischenablage kopieren", () => item.topic);
    }

    _addHistoryActions(menu, item) {
        const markShown = new PopupMenu.PopupMenuItem("Filme als gesehen markieren");
        markShown.connect("activate", () => this._runHistoryAdd(item));
        menu.addMenuItem(markShown);

        const markUnshown = new PopupMenu.PopupMenuItem("Filme als ungesehen markieren");
        markUnshown.connect("activate", () => this._runHistoryRemove(item));
        menu.addMenuItem(markUnshown);
    }

    _addFilterActions(menu, item) {
        const currentValue = (name) => this._toTrimmed(item[name] || "");

        const filterMenu = new PopupMenu.PopupSubMenuMenuItem("Filter");

        const senderFilterItem = new PopupMenu.PopupMenuItem("nach Sender filtern");
        senderFilterItem.connect("activate", () => {
            this._applyFilterSettings("sender-filter", currentValue("sender"), {
                fallback: item.topic || item.title || item.genre || ""
            });
        });
        filterMenu.menu.addMenuItem(senderFilterItem);

        const genreFilterItem = new PopupMenu.PopupMenuItem("nach Genre filtern");
        genreFilterItem.connect("activate", () => {
            this._applyFilterSettings("genre-filter", currentValue("genre"), {
                fallback: item.sender || item.title || item.topic || ""
            });
        });
        filterMenu.menu.addMenuItem(genreFilterItem);

        const topicFilterItem = new PopupMenu.PopupMenuItem("nach Thema filtern");
        topicFilterItem.connect("activate", () => {
            this._applyFilterSettings("topic-filter", currentValue("topic"), {
                fallback: item.sender || item.title || item.genre || ""
            });
        });
        filterMenu.menu.addMenuItem(topicFilterItem);

        const titleFilterItem = new PopupMenu.PopupMenuItem("nach Titel filtern");
        titleFilterItem.connect("activate", () => {
            this._applyFilterSettings("title-filter", currentValue("title"), {
                fallback: item.sender || item.topic || item.genre || ""
            });
        });
        filterMenu.menu.addMenuItem(titleFilterItem);

        const topicTitleFilterItem = new PopupMenu.PopupMenuItem("nach Thema oder Titel filtern");
        topicTitleFilterItem.connect("activate", () => {
            this._applyFilterSettings("theme-title-filter", currentValue("topic") || currentValue("title"), {
                fallback: item.sender || item.topic || item.title || item.genre || "",
                status: "Thema oder Titel"
            });
        });
        filterMenu.menu.addMenuItem(topicTitleFilterItem);

        const somewhereFilterItem = new PopupMenu.PopupMenuItem("nach Irgendwo filtern");
        somewhereFilterItem.connect("activate", () => {
            const value = currentValue("title") || currentValue("topic") || currentValue("genre") || currentValue("date") || currentValue("description");
            this._applyFilterSettings("somewhere-filter", value, {
                fallback: value,
                status: "Irgendwo"
            });
        });
        filterMenu.menu.addMenuItem(somewhereFilterItem);

        const senderTopicFilterItem = new PopupMenu.PopupMenuItem("nach Sender und Thema filtern");
        senderTopicFilterItem.connect("activate", () => {
            this._applyFilterSettings("sender-filter", currentValue("sender"), {
                fallback: item.genre || item.title || ""
            }, "topic-filter", currentValue("topic"), {
                fallback: item.sender || item.title || ""
            });
        });
        filterMenu.menu.addMenuItem(senderTopicFilterItem);

        const senderTitleFilterItem = new PopupMenu.PopupMenuItem("nach Sender, und Titel filtern");
        senderTitleFilterItem.connect("activate", () => {
            this._applyFilterSettings("sender-filter", currentValue("sender"), {
                fallback: item.topic || item.genre || ""
            }, "title-filter", currentValue("title"), {
                fallback: item.sender || item.topic || item.genre || ""
            });
        });
        filterMenu.menu.addMenuItem(senderTitleFilterItem);

        menu.addMenuItem(filterMenu);
    }

    _applyFilterSettings(settingName, rawValue, statusMeta, secondaryName, secondaryRawValue, secondaryStatusMeta) {
        const value = this._toTrimmed(rawValue);
        if (!value) {
            const settingText = statusMeta && statusMeta.status ? `${statusMeta.status}-Wert` : `${settingName.replace(/-/g, " ")}wert`;
            const fallback = statusMeta && statusMeta.fallback ? ` (${statusMeta.fallback})` : "";
            this._setStatus(`Filter kann nicht gesetzt werden: kein ${settingText}${fallback}`);
            return;
        }

        const updates = [{
            name: settingName,
            value
        }];
        this._bookmarkFilterSnapshot = null;

        if (secondaryName) {
            const secondaryValue = this._toTrimmed(secondaryRawValue);
            if (!secondaryValue) {
                const secondaryText = secondaryStatusMeta && secondaryStatusMeta.status ? `${secondaryStatusMeta.status}-Wert` : `${secondaryName.replace(/-/g, " ")}wert`;
                const fallback = secondaryStatusMeta && secondaryStatusMeta.fallback ? ` (${secondaryStatusMeta.fallback})` : "";
                this._setStatus(`Filter kann nicht gesetzt werden: kein ${secondaryText}${fallback}`);
                return;
            }
            updates.push({
                name: secondaryName,
                value: secondaryValue
            });
        }

        this._isSyncingFilterSettingsFromSettings = true;
        try {
            this._isSyncingSearchQueryFromSettings = secondaryName === "search-query" || settingName === "search-query";
            for (const update of updates) {
                if (update.name === "sender-filter") {
                    this.senderFilter = update.value;
                    this.settings.setValue("sender-filter", update.value);
                } else if (update.name === "genre-filter") {
                    this.genreFilter = update.value;
                    this.settings.setValue("genre-filter", update.value);
                } else if (update.name === "topic-filter") {
                    this.topicFilter = update.value;
                    this.settings.setValue("topic-filter", update.value);
                } else if (update.name === "title-filter") {
                    this.titleFilter = update.value;
                    this.settings.setValue("title-filter", update.value);
                } else if (update.name === "theme-title-filter") {
                    this.themeTitleFilter = update.value;
                    this.settings.setValue("theme-title-filter", update.value);
                } else if (update.name === "somewhere-filter") {
                    this.somewhereFilter = update.value;
                    this.settings.setValue("somewhere-filter", update.value);
                } else if (update.name === "search-query") {
                    this.searchQuery = update.value;
                    this._activeSearchQuery = update.value;
                    this.settings.setValue("search-query", update.value);
                    if (this._searchEntry && this._searchEntry.get_text() !== update.value) {
                        this._searchEntry.set_text(update.value);
                    }
                }
            }
        } finally {
            this._isSyncingSearchQueryFromSettings = false;
            this._isSyncingFilterSettingsFromSettings = false;
        }

        this._refreshFilterSummary();
        this._runSearch();
    }

    _applySearchQueryFilter(rawValue, statusMeta) {
        const value = this._toTrimmed(rawValue);
        if (!value) {
            const fallback = statusMeta && statusMeta.fallback ? ` (${statusMeta.fallback})` : "";
            this._setStatus(`Filter kann nicht gesetzt werden: kein Titelwert${fallback}`);
            return;
        }

        this._isSyncingSearchQueryFromSettings = true;
        this._activeSearchQuery = value;
        try {
            this.searchQuery = value;
            this.settings.setValue("search-query", value);
            if (this._searchEntry && this._searchEntry.get_text() !== value) {
                this._searchEntry.set_text(value);
            }
        } finally {
            this._isSyncingSearchQueryFromSettings = false;
        }

        this._runSearch(value);
    }

    _addBlacklistActions(menu, item) {
        const blacklistMenu = new PopupMenu.PopupSubMenuMenuItem("Blacklist");

        const addFull = new PopupMenu.PopupMenuItem("Blacklist-Eintrag für das Audio erstellen");
        addFull.connect("activate", () => this._runBlacklistAdd(item, {
            sender: item.sender || "",
            genre: item.genre || "",
            topic: item.topic || "",
            title: item.title || ""
        }));
        blacklistMenu.menu.addMenuItem(addFull);

        const addSenderGenre = new PopupMenu.PopupMenuItem("Sender und Genre direkt in die Blacklist einfügen");
        addSenderGenre.connect("activate", () => this._runBlacklistAdd(item, {
            sender: item.sender || "",
            genre: item.genre || "",
            topic: item.topic || ""
        }));
        blacklistMenu.menu.addMenuItem(addSenderGenre);

        const addSenderTopic = new PopupMenu.PopupMenuItem("Sender und Thema direkt in die Blacklist einfügen");
        addSenderTopic.connect("activate", () => this._runBlacklistAdd(item, {
            sender: item.sender || "",
            topic: item.topic || ""
        }));
        blacklistMenu.menu.addMenuItem(addSenderTopic);

        const addTopic = new PopupMenu.PopupMenuItem("Thema direkt in die Blacklist einfügen");
        addTopic.connect("activate", () => this._runBlacklistAdd(item, {
            topic: item.topic || ""
        }));
        blacklistMenu.menu.addMenuItem(addTopic);

        const addTitle = new PopupMenu.PopupMenuItem("Titel direkt in die Blacklist einfügen");
        addTitle.connect("activate", () => this._runBlacklistAdd(item, {
            title: item.title || ""
        }));
        blacklistMenu.menu.addMenuItem(addTitle);

        const addThemeTitle = new PopupMenu.PopupMenuItem("Thema oder Titel direkt in die Blacklist einfügen");
        addThemeTitle.connect("activate", () => {
            const themeTitle = this._toTrimmed(item.topic || item.title || "");
            this._runBlacklistAdd(item, {
                themeTitle
            });
        });
        blacklistMenu.menu.addMenuItem(addThemeTitle);

        menu.addMenuItem(blacklistMenu);
    }

    _addCopyFieldAction(menu, label, value) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.connect("activate", () => this._copyToClipboard(typeof value === "function" ? value() : value, label));
        menu.addMenuItem(item);
    }

    _copyToClipboard(value, actionLabel) {
        const text = this._toTrimmed(value);
        if (!text) {
            this._setStatus(`${actionLabel}: kein Wert`);
            return;
        }

        try {
            if (!St.Clipboard || !St.ClipboardType || typeof St.Clipboard.get_default !== "function") {
                throw new Error("Clipboard-API nicht verfügbar");
            }
            const clipboard = St.Clipboard.get_default();
            if (!clipboard || typeof clipboard.set_text !== "function") {
                throw new Error("Clipboard-Objekt nicht verfügbar");
            }
            clipboard.set_text(St.ClipboardType.CLIPBOARD, text);
            this._setStatus(`${actionLabel}: kopiert`);
        } catch (error) {
            this._setStatus(`Clipboard-Fehler: ${actionLabel}: ${error.message}`);
        }
    }

    _yesNoInfoValue(value) {
        if (typeof value === "boolean") {
            return value ? "Ja" : "Nein";
        }
        const text = this._toTrimmed(String(value)).toLowerCase();
        return text === "1" || text === "true" || text === "yes" || text === "ja" || text === "on" ? "Ja" : "Nein";
    }

    _hasQueueInfoFields(item) {
        const safeItem = item || {};
        return [
            "status",
            "folder",
            "download_file_name",
            "download_file_name_template",
            "info_file",
            "error",
            "placed_back"
        ].some((key) => Object.prototype.hasOwnProperty.call(safeItem, key));
    }

    _setInfoSection(item) {
        if (!this._infoSection) {
            return;
        }

        const safeItem = item || {};
        const fields = [
            ["Titel", safeItem.title],
            ["Sender", safeItem.sender],
            ["Genre", safeItem.genre],
            ["Thema", safeItem.topic],
            ["Datum", safeItem.date],
            ["Zeit", safeItem.time],
            ["Dauer [min]", safeItem.duration],
            ["Größe [MB]", safeItem.size],
            ["Neu", this._yesNoInfoValue(safeItem.is_new)],
            ["Podcast", this._yesNoInfoValue(safeItem.podcast)],
            ["Beschreibung", safeItem.description],
        ];

        if (this._hasQueueInfoFields(safeItem)) {
            fields.push(
                ["Status", safeItem.status],
                ["Ordner", safeItem.folder],
                ["Dateiname", safeItem.download_file_name],
                ["Dateinamensvorlage", safeItem.download_file_name_template],
                ["Infodatei", this._yesNoInfoValue(safeItem.info_file)],
                ["Fehler", safeItem.error],
                ["Zurückgestellt", this._yesNoInfoValue(safeItem.placed_back)]
            );
        }

        fields.push(
            {
                label: "URL",
                value: safeItem.url,
                clickable: true,
                action: (value) => this._xdgOpen(value)
            },
            {
                label: "Website",
                value: safeItem.website,
                clickable: true,
                action: (value) => this._xdgOpen(value)
            },
            ["Pfad", safeItem.path]
        );

        this._renderInfoSection(fields);
    }

    _renderInfoSection(fields = []) {
        if (!this._infoSection) {
            return;
        }

        if (!this._infoHeaderItem) {
            this._infoHeaderItem = this._createSectionHeading(this._infoSection, "Audioinformation");
            this._infoEmptyItem = this._createSectionStatus(this._infoSection, "Keine Audioinformation verfügbar");
        }
        for (const row of this._infoRows.values()) {
            row.actor.hide();
        }
        let hasField = false;
        for (const field of fields) {
            if (!field) {
                continue;
            }
            const isTuple = Array.isArray(field);
            const label = isTuple ? field[0] : field.label;
            const value = isTuple ? field[1] : field.value;
            const clickable = isTuple ? false : field.clickable;
            const action = isTuple ? null : field.action;
            if (!value) {
                continue;
            }
            hasField = true;
            const itemLabel = `${label}: ${this._shortText(value)}`;
            const rowKey = `${clickable === true ? "action" : "copy"}:${label}`;
            let itemRow = this._infoRows.get(rowKey);
            if (!itemRow) {
                if (clickable === true) {
                    itemRow = new PopupMenu.PopupMenuItem("");
                    itemRow.connect("activate", () => {
                        const current = itemRow._atcinnaField;
                        if (current && typeof current.action === "function") {
                            current.action(current.value);
                        }
                    });
                } else {
                    itemRow = new PopupMenu.PopupSubMenuMenuItem("");
                    const copyItem = new PopupMenu.PopupMenuItem("Kopieren");
                    copyItem.connect("activate", () => {
                        const current = itemRow._atcinnaField;
                        if (current) {
                            this._copyToClipboard(current.value, "Kopieren");
                        }
                    });
                    itemRow.menu.addMenuItem(copyItem);
                }
                this._infoRows.set(rowKey, itemRow);
                this._infoSection.addMenuItem(itemRow);
            }
            itemRow._atcinnaField = { value, action };
            itemRow.label.text = itemLabel;
            itemRow.actor.show();
        }
        this._infoHeaderItem.actor.show();
        this._infoEmptyItem.actor[hasField ? "hide" : "show"]();
    }

    _addWebsiteAction(menu, item) {
        const web = new PopupMenu.PopupMenuItem("Webseite");
        web.connect("activate", () => {
            const website = this._toTrimmed(item.website || "");
            if (website) {
                this._xdgOpen(website);
            }
        });
        menu.addMenuItem(web);
        return web;
    }

    _runHistoryAdd(item, callback = null) {
        this._runHelper([
            "history-add",
            ...this._entryArgs(item)
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`history-add fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                if (callback) {
                    callback(false, 0);
                }
                return;
            }
            try {
                const payload = JSON.parse((stdout || "{}"));
                if (payload.status !== "ok") {
                    this._setStatus("history-add: unerwartete Antwort");
                    if (callback) {
                        callback(false, 0);
                    }
                    return;
                }
                if (callback) {
                    callback(true, 1);
                } else {
                    this._loadHistory();
                }
            } catch (error) {
                this._setStatus(`history-add ungültige Antwort: ${error.message}`);
                if (callback) {
                    callback(false, 0);
                }
            }
        });
    }

    _runHistoryRemove(item, callback = null) {
        const url = item.url || "";
        if (!url) {
            this._setStatus("history-remove fehlgeschlagen: keine URL");
            if (callback) {
                callback(false, 0);
            }
            return;
        }
        this._runHelper([
            "history-remove",
            `--url=${url}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`history-remove fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                if (callback) {
                    callback(false, 0);
                }
                return;
            }
            try {
                const payload = JSON.parse((stdout || "{}"));
                if (payload.status !== "ok") {
                    this._setStatus("history-remove: unerwartete Antwort");
                    if (callback) {
                        callback(false, 0);
                    }
                    return;
                }
                if (callback) {
                    callback(true, payload.removed ? 1 : 0);
                } else {
                    this._setStatus(payload.removed ? "Als ungesehen markiert" : "nicht in History");
                    this._loadHistory();
                }
            } catch (error) {
                this._setStatus(`history-remove ungültige Antwort: ${error.message}`);
                if (callback) {
                    callback(false, 0);
                }
            }
        });
    }

    _runBlacklistAdd(item, fields) {
        const args = ["blacklist-add"];
        const sender = this._toTrimmed(fields.sender || "");
        const genre = this._toTrimmed(fields.genre || "");
        const topic = this._toTrimmed(fields.topic || "");
        const title = this._toTrimmed(fields.title || "");
        const themeTitle = this._toTrimmed(fields.themeTitle || fields.theme_title || "");
        if (!sender && !genre && !topic && !title && !themeTitle) {
            this._setStatus("Blacklist: keine Daten für Eintrag");
            return;
        }
        if (sender) {
            args.push(`--sender=${sender}`);
        }
        if (genre) {
            args.push(`--genre=${genre}`);
        }
        if (topic) {
            args.push(`--topic=${topic}`);
        }
        if (title) {
            args.push(`--title=${title}`);
        }
        if (themeTitle) {
            args.push(`--theme-title=${themeTitle}`);
        }

        this._setStatus(`Blacklist aktualisiere: ${item.title || item.topic || item.sender || "Eintrag"}`);
        this._runHelper(args, (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`Blacklist konnte nicht aktualisiert werden: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            try {
                const payload = JSON.parse((stdout || "{}"));
                if (payload.status !== "ok") {
                    this._setStatus("Blacklist: unerwartete Antwort");
                    return;
                }
                this._setStatus("Blacklist aktualisiert");
                this._loadSections();
                this._runSearch();
                this._runQueueList();
            } catch (error) {
                this._setStatus(`Blacklist ungültige Antwort: ${error.message}`);
            }
        });
    }

    _loadHistory() {
        this._runHelper([
            "history-list"
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`history-list fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            try {
                const payload = JSON.parse((stdout || "{}"));
                this._renderHistory(payload.results || []);
            } catch (error) {
                this._setStatus(`history-list ungültige Antwort: ${error.message}`);
            }
        }, { channel: "history", replace: true });
    }

    _runBookmarkAdd(item, callback = null) {
        this._runHelper([
            "bookmark-add",
            ...this._entryArgs(item)
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`bookmark-add fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                if (callback) {
                    callback(false, 0);
                }
                return;
            }
            try {
                const payload = JSON.parse((stdout || "{}"));
                if (payload.status !== "ok") {
                    this._setStatus("bookmark-add: unerwartete Antwort");
                    if (callback) {
                        callback(false, 0);
                    }
                    return;
                }
                if (callback) {
                    callback(true, 1);
                } else {
                    this._loadSections();
                }
            } catch (error) {
                this._setStatus(`bookmark-add ungültige Antwort: ${error.message}`);
                if (callback) {
                    callback(false, 0);
                }
            }
        });
    }

    _loadBookmarks() {
        this._runHelper([
            "bookmark-list"
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`bookmark-list fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            try {
                const payload = JSON.parse((stdout || "{}"));
                this._renderBookmarks(payload.results || []);
            } catch (error) {
                this._setStatus(`bookmark-list ungültige Antwort: ${error.message}`);
            }
        }, { channel: "bookmarks", replace: true });
    }

    _runBookmarkRemove(item, callback = null) {
        const url = item.url || "";
        if (!url) {
            this._setStatus("bookmark-remove fehlgeschlagen: keine URL");
            if (callback) {
                callback(false, 0);
            }
            return;
        }
        this._runHelper([
            "bookmark-remove",
            `--url=${url}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`bookmark-remove fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                if (callback) {
                    callback(false, 0);
                }
                return;
            }
            try {
                const payload = JSON.parse((stdout || "{}"));
                if (payload.status !== "ok") {
                    this._setStatus("bookmark-remove: unerwartete Antwort");
                    if (callback) {
                        callback(false, 0);
                    }
                    return;
                }
                if (callback) {
                    callback(true, payload.removed ? 1 : 0);
                } else {
                    this._loadBookmarks();
                }
            } catch (error) {
                this._setStatus(`bookmark-remove ungültige Antwort: ${error.message}`);
                if (callback) {
                    callback(false, 0);
                }
            }
        });
    }

    _runBookmarkClear() {
        this._runHelper([
            "bookmark-clear"
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`bookmark-clear fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                return;
            }
            try {
                const payload = JSON.parse((stdout || "{}"));
                if (payload.status !== "ok") {
                    this._setStatus("bookmark-clear: unerwartete Antwort");
                    return;
                }
                this._setStatus(`Bookmarks gelöscht: ${payload.removed || 0}`);
                this._loadBookmarks();
            } catch (error) {
                this._setStatus(`bookmark-clear ungültige Antwort: ${error.message}`);
            }
        });
    }

    _playItem(item) {
        const url = item.url || "";
        if (!url) {
            this._setStatus("abspielen fehlgeschlagen: keine URL");
            return;
        }
        this._runHistoryAdd(item, () => {
            this._xdgOpen(url);
        });
    }

    _runDownload(item) {
        const folder = this.downloadFolder || "";
        const fileNameTemplate = this.downloadFileNameTemplate || "";
        const infoFile = this.downloadInfoFile === true;
        this._setStatus(`lade herunter: ${item.title || "Eintrag"}`);
        const url = item.url || "";
        if (!url) {
            this._setStatus("Download fehlgeschlagen: keine URL");
            return;
        }
        this._runHelper([
            "download",
            ...this._entryArgs(item),
            `--folder=${folder}`,
            `--download-file-name-template=${fileNameTemplate}`,
            `--info-file=${infoFile ? "true" : "false"}`
        ], (status, stdout, stderr) => {
            if (status !== CMD_SUCCESS) {
                this._setStatus(`download fehlgeschlagen: ${stderr || "unbekannter Fehler"}`);
                this._notifyDownloadResult(item.title || "Eintrag", "error", stderr || "unbekannter Fehler");
                this._maybeShowDownloadErrors();
                return;
            }
            let payload = {};
            try {
                payload = JSON.parse(stdout || "{}");
                const title = item.title || "Eintrag";
                if (payload.path) {
                    this._setStatus(`gespeichert: ${payload.path}`);
                    this._notifyDownloadResult(title, "finished", payload.path);
                } else {
                    this._setStatus("download abgeschlossen");
                    this._notifyDownloadResult(title, "finished", "erfolgreich abgeschlossen");
                }
            } catch (error) {
                this._setStatus(`download Antwort ungültig: ${error.message}`);
                this._notifyDownloadResult(item.title || "Eintrag", "error", error.message);
            }
        });
    }

    _xdgOpen(uri) {
        if (!uri) {
            this._setStatus("öffnen fehlgeschlagen: keine URL");
            return false;
        }

        const targetUri = `${uri}`.trim();
        const lowered = targetUri.toLowerCase();
        if (!lowered.startsWith("http://") && !lowered.startsWith("https://")) {
            this._setStatus("öffnen fehlgeschlagen: unzulässiges URL-Schema");
            return false;
        }

        this._setStatus(`öffne: ${targetUri}`);
        Util.spawn(["xdg-open", targetUri]);
        return true;
    }

    _clearResults() {
        this._resultItemsCache = [];
        this._resultSelectionItems.clear();
        this._setResultStaticVisibility(false);
        this._hideUnusedResultRows(0);
        this._ensureResultEmptyItem();
        this._resultEmptyItem.actor.show();
        this._updateResultSelectionActionState();
        this._clearHistoryAndFavorites();
    }

    _getActiveSearchQuery() {
        if (this._searchEntry) {
            return this._searchEntry.get_text();
        }
        return this._activeSearchQuery || this.searchQuery || "";
    }

    _onSearchSettingsChanged() {
        this._activeSearchQuery = this.searchQuery || "";
        if (this._searchEntry && this._searchEntry.get_text() !== this.searchQuery) {
            this._isSyncingSearchQueryFromSettings = true;
            try {
                this._searchEntry.set_text(this.searchQuery || "");
            } finally {
                this._isSyncingSearchQueryFromSettings = false;
            }
        }
        this._refreshFilterSummary();
        this._runSearch(this.searchQuery || "");
    }

    _onMaxHitsChanged() {
        this._runSearch();
    }

    on_applet_clicked(event) {
        if (event && typeof event.get_button === "function" && event.get_button() !== 1) {
            return;
        }
        if (!this._removed && this.menu) {
            this.menu.open(true);
        }
    }

    _logCleanupError(error) {
        if (typeof global !== "undefined" && global && typeof global.logError === "function") {
            global.logError(error);
        }
    }

    _cleanupMenuResource(menuProperty, managerProperty) {
        const menu = this[menuProperty];
        const manager = this[managerProperty];
        if (!menu && !manager) {
            return true;
        }
        if (!this._menuCleanupState) {
            this._menuCleanupState = {};
        }
        const stateKey = `${menuProperty}:${managerProperty}`;
        const state = this._menuCleanupState[stateKey] || {
            managerReleased: !manager,
            managerNeedsDestroy: false,
            menuDestroyed: !menu
        };
        this._menuCleanupState[stateKey] = state;

        let success = true;
        if (menu && menu.isOpen === true) {
            try {
                if (typeof menu.close !== "function") {
                    throw new Error("Menu close operation is unavailable");
                }
                menu.close(false);
                if (menu.isOpen === true) {
                    throw new Error("Menu remained open after cleanup");
                }
            } catch (error) {
                this._logCleanupError(error);
                success = false;
            }
        }

        if (manager && manager.grabbed === true) {
            try {
                if (typeof manager._ungrab !== "function") {
                    throw new Error("Menu manager ungrab operation is unavailable");
                }
                manager._ungrab();
                if (manager.grabbed === true) {
                    throw new Error("Menu manager retained its modal grab");
                }
            } catch (error) {
                this._logCleanupError(error);
                success = false;
            }
        }

        if (success && manager && !state.managerReleased && state.managerNeedsDestroy) {
            try {
                if (typeof manager.destroy !== "function") {
                    throw new Error("Menu manager destroy operation is unavailable");
                }
                manager.destroy();
                state.managerNeedsDestroy = false;
                state.managerReleased = true;
            } catch (error) {
                this._logCleanupError(error);
                success = false;
            }
        } else if (success && manager && menu && !state.managerReleased) {
            try {
                if (typeof manager.removeMenu !== "function") {
                    throw new Error("Menu manager removal operation is unavailable");
                }
                manager.removeMenu(menu);
                const managedMenus = Array.isArray(manager._menus)
                    ? manager._menus
                    : (Array.isArray(manager.menus) ? manager.menus : null);
                if (managedMenus && managedMenus.indexOf(menu) !== -1) {
                    throw new Error("Menu remained registered after cleanup");
                }
                if (managedMenus && managedMenus.length > 0) {
                    if (typeof manager.destroy !== "function") {
                        throw new Error("Menu manager retained child menus without a destroy operation");
                    }
                    manager.destroy();
                }
                state.managerReleased = true;
            } catch (error) {
                const managedMenus = Array.isArray(manager._menus)
                    ? manager._menus
                    : (Array.isArray(manager.menus) ? manager.menus : null);
                if (managedMenus && managedMenus.indexOf(menu) === -1) {
                    state.managerNeedsDestroy = true;
                }
                this._logCleanupError(error);
                success = false;
            }
        } else if (success && manager && !menu && !state.managerReleased) {
            try {
                if (typeof manager.destroy !== "function") {
                    throw new Error("Menu manager destroy operation is unavailable");
                }
                manager.destroy();
                state.managerReleased = true;
            } catch (error) {
                this._logCleanupError(error);
                success = false;
            }
        }

        if (success && menu && !state.menuDestroyed) {
            try {
                if (typeof menu.destroy !== "function") {
                    throw new Error("Menu destroy operation is unavailable");
                }
                menu.destroy();
                state.menuDestroyed = true;
            } catch (error) {
                this._logCleanupError(error);
                success = false;
            }
        }

        if (success && state.managerReleased && state.menuDestroyed) {
            this[menuProperty] = null;
            this[managerProperty] = null;
            delete this._menuCleanupState[stateKey];
            return true;
        }
        return false;
    }

    on_applet_removed_from_panel() {
        if (this._cleanupComplete) {
            return;
        }
        this._removed = true;
        this._unregisterDbusInterface();
        if (this._refreshTimer > 0) {
            GLib.source_remove(this._refreshTimer);
            this._refreshTimer = 0;
        }
        if (this._searchDebounceTimer > 0) {
            GLib.source_remove(this._searchDebounceTimer);
            this._searchDebounceTimer = 0;
        }
        for (const operation of this._helperProcesses) {
            this._cancelOwnedOperation(operation);
        }
        let settingsClean = true;
        if (this.settings) {
            try {
                this.settings.finalize();
                this.settings = null;
            } catch (error) {
                this._logCleanupError(error);
                settingsClean = false;
            }
        }
        const appletMenuClean = this._cleanupMenuResource("menu", "menuManager");
        const contextMenuClean = this._cleanupMenuResource("_applet_context_menu", "_menuManager");
        this._cleanupComplete = settingsClean && appletMenuClean && contextMenuClean;
    }

    destroy() {
        this.on_applet_removed_from_panel();
    }
}

function main(metadata, orientation, panelHeight, instanceId) {
    return new ATCinnaApplet(metadata, orientation, panelHeight, instanceId);
}
