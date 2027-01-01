import { createTheme } from '@mui/material/styles';

export function getTheme(mode = 'light') {
  const day = mode === 'light';
  const line = day ? '#cbd5df' : '#435770';
  const paper = day ? '#ffffff' : '#172739';
  const ink = day ? '#162b40' : '#f2f6fa';
  const band = day ? '#eaf0f6' : '#243a50';
  const primary = day ? '#174f84' : '#9acbff';
  return createTheme({
    palette: {
      mode, divider: line,
      primary: { main: primary, contrastText: day ? '#fff' : '#102235' },
      secondary: { main: day ? '#15685e' : '#87d9c9' },
      success: { main: day ? '#196642' : '#89d8ab' },
      warning: { main: day ? '#884500' : '#ffca7d' },
      error: { main: day ? '#ac292c' : '#ffa5a5' },
      info: { main: primary },
      background: { default: day ? '#f2f5f8' : '#0f1b29', paper },
      text: { primary: ink, secondary: day ? '#475c70' : '#bfccdb' },
    },
    shape: { borderRadius: 4 },
    typography: {
      fontFamily: '"Segoe UI Variable Text", "Segoe UI", Arial, sans-serif',
      h1: { fontSize: '1.625rem', fontWeight: 700 },
      h2: { fontSize: '1.25rem', fontWeight: 600 },
      h3: { fontSize: '1.75rem', fontWeight: 700 },
      h4: { fontSize: '1.5rem', fontWeight: 700 },
      h5: { fontSize: '1.2rem', fontWeight: 600 },
      h6: { fontSize: '1.0625rem', fontWeight: 600 },
      caption: { fontSize: '.8125rem', lineHeight: 1.5 },
      body1: { fontSize: '1rem', lineHeight: 1.5 },
      body2: { fontSize: '.9375rem', lineHeight: 1.55 },
      button: { textTransform: 'none', fontWeight: 600 },
    },
    components: {
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiCard: { defaultProps: { variant: 'outlined' } },
      MuiButton: { defaultProps: { disableElevation: true },
        styleOverrides: { root: { minHeight: 38, paddingInline: 16 } } },
      MuiIconButton: { defaultProps: { disableRipple: true }, styleOverrides: { root: { minHeight: 36, minWidth: 36 } } },
      MuiOutlinedInput: { styleOverrides: { notchedOutline: { borderColor: day ? '#77899b' : '#94a8bd' } } },
      MuiChip: { styleOverrides: { root: { borderRadius: 4, fontWeight: 600 } } },
      MuiTab: { styleOverrides: { root: { textTransform: 'none', minHeight: 44, fontWeight: 600 } } },
      MuiTabs: { defaultProps: { variant: 'scrollable', scrollButtons: 'auto', allowScrollButtonsMobile: true } },
      MuiTableContainer: { styleOverrides: { root: { overflowX: 'auto' } } },
      MuiTableCell: { styleOverrides: {
        root: { borderColor: line, padding: '11px 14px', fontVariantNumeric: 'tabular-nums' },
        head: { backgroundColor: band, color: ink, fontWeight: 700 },
      } },
      MuiTableRow: { styleOverrides: { root: { '&:focus-within': { backgroundColor: band } } } },
      MuiTooltip: { styleOverrides: { tooltip: { backgroundColor: '#142e47', color: '#fff', fontSize: '.875rem' } } },
      MuiDialogTitle: { styleOverrides: { root: { borderBottom: '1px solid ' + line } } },
      MuiDialogActions: { styleOverrides: { root: { padding: 16, flexWrap: 'wrap', gap: 8 } } },
    },
  });
}

export default getTheme();
