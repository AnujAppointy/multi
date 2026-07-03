"use client";

import { useState } from "react";
import { Check, Clipboard } from "lucide-react";

export function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  return (
    <button className="button" onClick={copy} type="button">
      {copied ? <Check size={15} /> : <Clipboard size={15} />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
