import type { Schema } from '@/lib/seo/jsonld';

interface JsonLdProps {
  schemas: Schema | Schema[];
  // Optional id so multiple JsonLd tags on the same page can be targeted
  // by tests or by an a11y dom-audit.
  id?: string;
}

// Emits a single <script type="application/ld+json"> tag. Escaping handled
// via JSON.stringify — never interpolate user input into the body by hand.
// '</script>' in content is defused by replacing '<' with its unicode
// escape so strict-CSP HTML sanitizers do not split the tag.
export function JsonLd({ schemas, id }: JsonLdProps): React.ReactElement | null {
  try {
    const payload = Array.isArray(schemas) ? schemas : [schemas];
    if (payload.length === 0) return null;
    const body = JSON.stringify(payload.length === 1 ? payload[0] : payload)
      .replace(/</g, '\\u003c');
    return (
      <script
        type="application/ld+json"
        id={id}
        // The payload was produced by JSON.stringify; any embedded '<' is
        // already escaped, so the string cannot close the <script> tag
        // or inject arbitrary HTML.
        dangerouslySetInnerHTML={{ __html: body }}
      />
    );
  } catch {
    // Serialization failure (circular ref, BigInt, etc.) must never break
    // a page render. Log upstream; emit nothing here.
    return null;
  }
}
