// Only replace the Forge runtime boundaries. Keep the real resolver and app modules.
export function resolve(specifier, context, nextResolve) {
  if (specifier === '@forge/api' || specifier === '@forge/kvs') {
    return { url: new URL('./forge.js', import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
