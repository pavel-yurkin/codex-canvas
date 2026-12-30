import { lazy, memo, Suspense } from 'react';

function FormulaSource({ formula }) {
  return <span title="Не удалось отобразить формулу">{formula}</span>;
}

function typeset(renderToString, { formula, display }) {
  try {
    const html = renderToString(formula, {
      displayMode: display,
      output: 'htmlAndMathml',
      trust: false,
      throwOnError: true,
      strict: 'ignore',
      maxExpand: 500,
      maxSize: 10,
    });
    return <span dangerouslySetInnerHTML={{ __html: html }} />;
  } catch {
    return <FormulaSource formula={formula} />;
  }
}

const Typeset = lazy(async () => {
  try {
    const [{ renderToString }] = await Promise.all([import('katex'), import('./chat-formula.css')]);
    return { default: props => typeset(renderToString, props) };
  } catch {
    return { default: FormulaSource };
  }
});

export default memo(function ChatFormula({ formula, display = false }) {
  return (
    <span className={display ? 'chat-formula chat-formula-display' : 'chat-formula'}>
      {formula.length > 8192 ? <FormulaSource formula={formula} /> : (
        <Suspense fallback={formula}>
          <Typeset formula={formula} display={display} />
        </Suspense>
      )}
    </span>
  );
});
