// The engine functions the render commands call (wave 03): the render run and the game session
// (session/), the PNG reader, the comparison and the quality checks (imaging/), the visual
// expectations. Gathered in one object so that the tests replace the parts that need a game.
import {
  checkRenderedFile,
  compareImages,
  createRenderSession,
  decodePng,
  evaluateExpectations,
  loadExpectations,
  REPRODUCIBILITY,
  runRender,
} from '@mas/core'

export interface RenderEngine {
  readonly runRender: typeof runRender
  readonly createRenderSession: typeof createRenderSession
  readonly checkRenderedFile: typeof checkRenderedFile
  readonly decodePng: typeof decodePng
  readonly compareImages: typeof compareImages
  /** Two renders are the same image when at most maxRatio of the pixels differ by more than threshold. */
  readonly reproducibility: typeof REPRODUCIBILITY
  readonly loadExpectations: typeof loadExpectations
  readonly evaluateExpectations: typeof evaluateExpectations
}

export const systemRenderEngine: RenderEngine = {
  runRender,
  createRenderSession,
  checkRenderedFile,
  decodePng,
  compareImages,
  reproducibility: REPRODUCIBILITY,
  loadExpectations,
  evaluateExpectations,
}
