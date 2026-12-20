import { beforeAll } from 'vitest'
import { resetTestEnv } from './vitest.test-env'

resetTestEnv()
beforeAll(() => resetTestEnv())
