let persistence = null;

export function setPersistence(instance) {
  persistence = instance || null;
}

export function getPersistence() {
  return persistence;
}

