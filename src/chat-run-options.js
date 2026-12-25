export function currentModel(models, model) {
  return models?.find(item => model ? item.model === model || item.id === model : item.isDefault);
}

export function supportsSpeed(model, tier) {
  if (tier === 'fast') return Boolean(model?.supportsFast);
  if (tier === 'ultrafast') return Boolean(model?.supportsUltrafast);
  return tier === 'default';
}

export function changeModel(options, model, models) {
  const next = { ...options };
  const selected = currentModel(models, model);
  if (model) next.model = model;
  else delete next.model;
  if (!selected?.supportedReasoningEfforts?.some(item => item.reasoningEffort === next.effort)) delete next.effort;
  if (!supportsSpeed(selected, next.serviceTier)) delete next.serviceTier;
  return next;
}

// Send the effective defaults, too. A resumed Codex thread may otherwise reuse a
// previously selected model, reasoning level or service tier after a reset.
export function turnOptions(options = {}, models) {
  const selected = currentModel(models, options.model);
  return {
    ...options,
    model: selected?.model || selected?.id || options.model,
    effort: options.effort ?? selected?.defaultReasoningEffort,
    serviceTier: options.serviceTier ?? 'default',
  };
}
