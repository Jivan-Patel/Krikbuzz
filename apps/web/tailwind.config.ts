import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        paper: {
          50: '#FFFFFF',
          100: '#F3F4F6',
          200: '#E5E7EB',
          300: '#D1D5DB',
        },
        broadcast: {
          700: '#2A3342',
          800: '#1D2531',
          900: '#141A23',
          950: '#0D1117',
        },
        turf: {
          50: '#ECFDF5',
          100: '#D1FAE5',
          500: '#00875A',
          600: '#00734C',
          700: '#005C3D',
        },
      },
    },
  },
  plugins: [],
};

export default config;
