/**
 * Clerk's components (sign-in, sign-up, profile, user menu) themed with the
 * Disco Energy tokens. Passed once to <ClerkProvider> so every Clerk surface matches.
 * Clerk needs literal colours here, so these mirror the @theme values in globals.css.
 */
export const clerkAppearance = {
  variables: {
    colorPrimary: '#ff5c1a',
    colorPrimaryForeground: '#0f0f12',
    colorBackground: '#ffffff',
    colorForeground: '#0f0f12',
    colorMutedForeground: 'rgba(15, 15, 18, 0.68)',
    colorInput: '#ffffff',
    colorInputForeground: '#0f0f12',
    colorNeutral: '#0f0f12',
    colorBorder: '#d3cdc8',
    colorDanger: '#b42433',
    colorSuccess: '#167a52',
    colorWarning: '#8a5d00',
    colorRing: 'rgba(255, 92, 26, 0.35)',
    borderRadius: '10px',
    fontFamily: 'var(--font-dm-sans), system-ui, sans-serif',
  },
  elements: {
    headerTitle: 'font-display tracking-tight',
    formButtonPrimary: 'shadow-sm hover:shadow-glow transition-shadow',
  },
};
