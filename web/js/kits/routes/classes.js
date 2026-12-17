// The classes of route, by rank. An edge carries the number of the highest class among the
// routes on it; scripts/routes/prepare.sql (class_number) has the same numbers. A mode has
// the classes that its config names.
import { config } from './config.js';

export const CLASSES = [
  { key: 'national', number: 1, label: 'National' },
  { key: 'regional', number: 2, label: 'Regional' },
  { key: 'local', number: 3, label: 'Local' },
  { key: 'handicap', number: 4, label: 'Barrier-free' },        // the file's word for a route a wheelchair can take
];

/** The classes that the mode has. */
export const classes = () => CLASSES.filter((klass) => config.classes.includes(klass.key));
/** A class by the word the file has for it; none for a word that is not known. */
export const classNamed = (key) => CLASSES.find((klass) => klass.key === key);
/** What a route of a class is called: "national route". */
export const classTitle = (key) => `${(classNamed(key)?.label ?? key).toLowerCase()} route`;
/** SQL for the number of the class whose word is in `column`. */
export const classNumber = (column) => `CASE ${column} ${CLASSES.map((klass) => `WHEN '${klass.key}' THEN ${klass.number}`).join(' ')} END`;
