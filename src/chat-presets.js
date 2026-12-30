// In Command+1, Command+2, Command+3 order. The fourth slot starts empty.
export const quickChatPresets = [
  { id: 'astra-ultra', model: 'gpt-6.3-astra', effort: 'ultra' },
  { id: 'sol-ultra', model: 'gpt-6.2-sol', effort: 'ultra' },
  { id: 'sol-medium', model: 'gpt-6.2-sol', effort: 'medium' },
];

export const chatPresets = [
  ...quickChatPresets,
  { id: 'sol-high', model: 'gpt-6.2-sol', effort: 'high' },
];
