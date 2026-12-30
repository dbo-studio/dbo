import { constants } from '@/core/constants';
import { DEFAULT_APP_FONT_ID, DEFAULT_EDITOR_FONT_ID } from '@/core/fonts';
import { getDefaultTheme } from '@/core/theme/themeRegistry';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import type { EditorSettings, GeneralSettings, SettingStore, ThemeSettings, UISettings } from './types';

type SettingState = SettingStore;

export const useSettingStore: UseBoundStore<StoreApi<SettingState>> = create<SettingState>()(
  devtools(
    persist(
      (set, get) => ({
        ui: {
          sidebar: {
            leftWidth: constants.defaultSidebarWidth,
            rightWidth: constants.defaultSidebarWidth,
            showLeft: true,
            showRight: false,
            rightSidebarTab: 0
          },
          showConnectionsDrawer: false,
          agentWorkspaceOpen: false,
          showAddConnection: false,
          duplicateConnectionId: undefined,
          showEditConnection: false,
          showQuickLookEditor: false,
          showConnectionPasswordPrompt: false,
          passwordPromptConnectionId: undefined,
          titleBar: {
            paddingLeft: 16,
            paddingTop: 8,
            draggable: false
          },
          bottomPanel: { open: false, tab: 'terminal', height: 280 },
          browseListWidth: 320
        },
        theme: {
          isDark: false,
          appFont: DEFAULT_APP_FONT_ID,
          editorFont: DEFAULT_EDITOR_FONT_ID,
          editorTheme: 'github-light',
          editorFontSize: 14,
          themeName: getDefaultTheme()
        },
        editor: {
          enableEditorAi: true,
          scrollToBottom: false,
          liveCheck: 'notProduction'
        },
        general: {
          debug: false,
          enableErrorReporting: false,
          enableAnalytics: true,
          enableSafeModeBiometrics: false,
          ignoredRelease: '',
          logsPath: '',
          version: '',
          release: undefined,
          backgroundAfterSeconds: 10,
          displayTimeZone: 'stored',
          keepRunningInBackground: true,
          notifications: {
            enabled: true,
            onlyWhenUnfocused: true,
            sound: false,
            query: true,
            import: true,
            export: true,
            backup: true
          }
        },
        setup: {
          hasCompletedSetup: false
        },
        editorContextByConnection: {},
        updateUI: (ui: Partial<UISettings>): void => {
          const oldUI = get().ui;
          const newUI = { ...oldUI, ...ui };
          set({ ui: newUI }, undefined, 'updateUI');
        },
        updateTheme: (theme: Partial<ThemeSettings>): void => {
          const oldTheme = get().theme;
          const newTheme = { ...oldTheme, ...theme };
          set({ theme: newTheme }, undefined, 'updateTheme');
        },
        updateEditor: (editor: Partial<EditorSettings>): void => {
          const oldEditor = get().editor;
          const newEditor = { ...oldEditor, ...editor };
          set({ editor: newEditor }, undefined, 'updateEditor');
        },
        updateGeneral: (general: Partial<GeneralSettings>): void => {
          const oldGeneral = get().general;
          const newGeneral = { ...oldGeneral, ...general };
          set({ general: newGeneral }, undefined, 'updateGeneral');
        },
        setEditorContextForConnection: (
          connectionId: string | number,
          context: { database: string; schema: string }
        ): void => {
          set(
            {
              editorContextByConnection: {
                ...get().editorContextByConnection,
                [String(connectionId)]: context
              }
            },
            undefined,
            'setEditorContextForConnection'
          );
        },
        clearEditorContextForConnection: (connectionId: string | number): void => {
          const next = { ...get().editorContextByConnection };
          delete next[String(connectionId)];
          set({ editorContextByConnection: next }, undefined, 'clearEditorContextForConnection');
        },
        completeSetup: (): void => {
          set({ setup: { hasCompletedSetup: true } }, undefined, 'completeSetup');
        }
      }),
      {
        name: 'settings',
        skipHydration: true,
        partialize: (state) => ({
          theme: state.theme,
          editor: state.editor,
          general: state.general,
          setup: state.setup,
          editorContextByConnection: state.editorContextByConnection,
          ui: {
            sidebar: state.ui.sidebar,
            bottomPanel: state.ui.bottomPanel,
            browseListWidth: state.ui.browseListWidth
          }
        }),
        merge: (persistedState, currentState) => {
          const persisted = persistedState as Partial<SettingState> | undefined;
          return {
            ...currentState,
            ...persisted,
            // Settings added later fall back to their defaults for people who saved before them.
            editor: { ...currentState.editor, ...persisted?.editor },
            general: {
              ...currentState.general,
              ...persisted?.general,
              notifications: { ...currentState.general.notifications, ...persisted?.general?.notifications }
            },
            ui: {
              ...currentState.ui,
              sidebar: {
                ...currentState.ui.sidebar,
                ...persisted?.ui?.sidebar
              },
              bottomPanel: {
                ...currentState.ui.bottomPanel,
                ...persisted?.ui?.bottomPanel
              },
              browseListWidth: persisted?.ui?.browseListWidth ?? currentState.ui.browseListWidth
            }
          };
        }
      }
    ),
    { name: 'settings' }
  )
);
