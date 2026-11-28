import * as generator from '../../../src/generators/postgresql/index.js'
import { runNestedSuite } from '../nestedSuite.js'

runNestedSuite('postgresql', generator)
