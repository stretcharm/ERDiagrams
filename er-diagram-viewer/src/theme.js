// src/theme.js
import { createTheme } from '@mui/material/styles';

const baseThemeOptions = {
  typography: {
    fontFamily: "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif",
  },
  components: {
    MuiCard: {
      styleOverrides: {
        root: {
          border: '2px solid',
        },
      },
    },
  },
};

export const themes = {
  dark: createTheme({
    ...baseThemeOptions,
    palette: {
      mode: 'dark',
      primary: { main: '#4a9eff' },
      background: { default: '#1a1a1a', paper: '#3a3a3a' },
      text: { primary: '#ffffff', secondary: '#cccccc' },
      borderColor: '#555555',
    },
  }),
  light: createTheme({
    ...baseThemeOptions,
    palette: {
      mode: 'light',
      primary: { main: '#2196f3' },
      background: { default: '#f5f5f5', paper: '#ffffff' },
      text: { primary: '#333333', secondary: '#666666' },
      borderColor: '#cccccc',
    },
  }),
  forest: createTheme({
    ...baseThemeOptions,
    palette: {
      mode: 'dark',
      primary: { main: '#4caf50' },
      background: { default: '#1a2f1a', paper: '#3a5a3a' },
      text: { primary: '#e8f5e8', secondary: '#c8e6c9' },
      borderColor: '#558b55',
    },
  }),
  ocean: createTheme({
    ...baseThemeOptions,
    palette: {
      mode: 'dark',
      primary: { main: '#00bcd4' },
      background: { default: '#0d1f2d', paper: '#26485c' },
      text: { primary: '#e0f7fa', secondary: '#b2ebf2' },
      borderColor: '#455a64',
    },
  }),
  sunset: createTheme({
    ...baseThemeOptions,
    palette: {
      mode: 'dark',
      primary: { main: '#ff9800' },
      background: { default: '#2d1b0d', paper: '#5c4026' },
      text: { primary: '#fff3e0', secondary: '#ffe0b2' },
      borderColor: '#8d6e63',
    },
  }),
};