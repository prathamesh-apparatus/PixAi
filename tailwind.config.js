/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#12291a',
        navy: '#ffffff',
        panel: '#f2f8f1',
        panel2: '#e9f4e8',
        line: '#d9e8d8',
        accent: '#16a34a',
        electric: '#16a34a',
        cy: '#16a34a',
        leaf: '#22c55e',
        mute: '#67806c',
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        soft: '0 18px 50px rgba(21, 74, 36, 0.14)',
        card: '0 8px 28px rgba(21, 74, 36, 0.10), inset 0 1px 0 rgba(255,255,255,0.65)',
        lift: '0 14px 36px rgba(21, 74, 36, 0.16)',
        glow: '0 10px 30px rgba(34, 197, 94, 0.35)',
      },
    },
  },
  plugins: [],
};
