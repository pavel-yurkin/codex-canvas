const viewportSelector = flow => flow + ' .react-flow__viewport'

export const readZoom = (page, flow = '.board-flow') => page.locator(viewportSelector(flow))
  .evaluate(element => new DOMMatrixReadOnly(getComputedStyle(element).transform).a)

export async function wheelZoom(page, delta, flow = '.board-flow', position) {
  const before = await readZoom(page, flow)
  const bounds = await page.locator(flow).boundingBox()
  const { x, y } = position ?? { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
  await page.mouse.move(x, y)
  await page.keyboard.down('Control')
  try {
    await page.mouse.wheel(0, delta)
    await page.waitForFunction(({ selector, before }) => {
      const element = document.querySelector(selector)
      return element && new DOMMatrixReadOnly(getComputedStyle(element).transform).a !== before
    }, { selector: viewportSelector(flow), before })
  } finally {
    await page.keyboard.up('Control')
  }
}

export async function fitCanvas(page) {
  await page.locator(viewportSelector('.board-flow')).waitFor()
  await page.keyboard.press('0')
}
