/** Marks a feature that is still being improved. */
export function BetaTag({ className = '' }: { className?: string }) {
  return (
    // pr-1: the italic ")" leans past its box and a truncating parent would clip it.
    <i className={`pr-1 normal-case tracking-normal ${className}`} data-qa="beta-tag"
      title="This feature is in beta and we are still improving it">(Beta)</i>
  );
}
