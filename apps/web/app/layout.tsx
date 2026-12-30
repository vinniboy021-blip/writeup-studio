// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Writeup Studio contributors
import './style.css';
export const metadata = { title: 'Writeup Studio', description: 'Workspace técnico de CTF' };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
