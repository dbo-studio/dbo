/** The short name of a NoSQL container: a MongoDB id is `database/collection`, an index has only its name. */
export const containerName = (containerId: string): string => containerId.slice(containerId.indexOf('/') + 1);
