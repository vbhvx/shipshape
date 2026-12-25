'use client';

import { useState } from 'react';
import { inputClass, Field, btnPrimary } from '@/components/flow/ui';

const TO = process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'hello@shipshape.example';

export default function ContactForm() {
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const href = `mailto:${TO}?subject=${encodeURIComponent(`Shipshape message from ${name || 'a visitor'}`)}&body=${encodeURIComponent(message)}`;
  return (
    <form className="max-w-lg space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6" onSubmit={(e) => { e.preventDefault(); window.location.href = href; }}>
      <Field label="Your name"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Message"><textarea className={inputClass} rows={5} value={message} onChange={(e) => setMessage(e.target.value)} required /></Field>
      <button className={btnPrimary} disabled={!message.trim()}>Open in email app</button>
    </form>
  );
}
