import { useCallback, useEffect, useRef, useState } from "react";
import type { PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import { definePluginApp, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SmartHomePage } from "./src/ui/SmartHomePage";
import { ConnectionSettingsSection } from "./src/ui/ConnectionSettingsSection";
import { requestRefresh } from "./src/ui/refresh-bus";
import {
  ALICE_STATION_PICKER_POPUP_ID,
  AliceComposerNotifyButton,
  AliceStationPickerPopup,
  aliceHeaderThreadAction,
  aliceMenuThreadAction,
  aliceSpeakMessageAction,
} from "./src/ui/thread-voice";

function SmartHomeHeaderActions(_props: PluginNavPanelProps) {
  const navigate = useBbNavigate();
  const [spinning, setSpinning] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const onRefresh = useCallback(() => {
    setSpinning(true);
    requestRefresh();
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setSpinning(false), 600);
  }, []);

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        className="size-8 text-muted-foreground hover:text-foreground"
        aria-label="Обновить"
        title="Обновить состояние устройств"
        disabled={spinning}
        onClick={onRefresh}
      >
        <Icon name="RefreshCw" className={spinning ? "size-4 animate-spin" : "size-4"} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-8 text-muted-foreground hover:text-foreground"
        aria-label="Настройки"
        title="Настройки плагина «Умный дом»"
        onClick={() => navigate.experimental_toSettings()}
      >
        <Icon name="Settings" className="size-4" />
      </Button>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "home",
    title: "Умный дом",
    icon: "alice-smart-home/yandex",
    path: "home",
    component: SmartHomePage,
    headerContent: SmartHomeHeaderActions,
  });

  app.slots.settingsSection({
    id: "yandex-connection",
    title: "Подключение к Яндексу",
    description:
      "Настройка OAuth-токена для официального API Умного дома (api.iot.yandex.net).",
    component: ConnectionSettingsSection,
  });

  app.slots.experimental_threadAction(aliceHeaderThreadAction);
  app.slots.experimental_threadAction(aliceMenuThreadAction);
  app.slots.messageAction(aliceSpeakMessageAction);
  app.composer.customize({
    id: "alice-notify",
    scopes: ["thread"],
    actions: [{ id: "alice-notify", component: AliceComposerNotifyButton }],
    experimental_popups: [
      {
        id: ALICE_STATION_PICKER_POPUP_ID,
        label: "Алиса для треда",
        component: AliceStationPickerPopup,
      },
    ],
  });
});
