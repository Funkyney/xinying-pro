import type { AiStatus } from "../shared/ai-contracts";
import type { AiSavedModelEntry } from "../shared/ai-harness-contracts";

export interface DirectorModelChoice {
  key: string;
  model: string;
  label: string;
  providerId?: string;
  providerName?: string;
  api?: string;
  saved: boolean;
}

export function collectDirectorModelChoices(status: AiStatus | null): DirectorModelChoice[] {
  if (!status) return [];
  const choices: DirectorModelChoice[] = [];
  const seen = new Set<string>();
  const providerNames = new Map((status.providers ?? []).map(p => [p.id, p.name]));

  const push = (entry: { model: string; label?: string; providerId?: string; api?: string; saved: boolean }) => {
    const model = entry.model.trim();
    if (!model) return;
    const providerId = entry.providerId || status.activeProviderId || "default";
    const key = `${providerId}::${model}`;
    if (seen.has(key)) return;
    seen.add(key);
    choices.push({
      key,
      model,
      label: entry.label?.trim() || model,
      providerId,
      providerName: providerNames.get(providerId),
      api: entry.api,
      saved: entry.saved,
    });
  };

  for (const provider of status.providers ?? []) {
    for (const item of provider.models ?? []) {
      push({ model: item.id, label: item.label, providerId: provider.id, api: item.api ?? provider.api, saved: true });
    }
  }
  for (const item of (status.savedModels ?? []) as AiSavedModelEntry[]) {
    push({ model: item.id, label: item.label, providerId: item.providerId ?? status.activeProviderId ?? undefined, api: item.api, saved: true });
  }
  if (status.model) {
    push({ model: status.model, providerId: status.activeProviderId ?? undefined, api: status.activeProtocol ?? status.apiProtocol, saved: true });
  }
  for (const model of status.availableModels ?? []) {
    push({ model, providerId: status.activeProviderId ?? undefined, saved: false });
  }
  return choices;
}

export function modelOptions(status: AiStatus | null) {
  const choices = collectDirectorModelChoices(status);
  if (!choices.length) return <option value="">尚未配置</option>;
  const multipleProviders = new Set(choices.map(c => c.providerId)).size > 1;
  return choices.map(choice => (
    <option key={choice.key} value={choice.model}>
      {multipleProviders && choice.providerName ? `[${choice.providerName}] ` : ""}
      {choice.label !== choice.model ? `${choice.label} (${choice.model})` : choice.model}
    </option>
  ));
}

