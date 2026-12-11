'use strict';
// Facade des generellen semantischen Active Learning. Die einzelnen Bausteine
// bleiben getrennt: Metadaten/Features, Training, Laufzeit-Inferenz.

module.exports = {
  ...require('./semantic-learning/shared'),
  ...require('./semantic-learning/train'),
  ...require('./semantic-learning/runtime'),
  ...require('./semantic-learning/redundancy'),
};
