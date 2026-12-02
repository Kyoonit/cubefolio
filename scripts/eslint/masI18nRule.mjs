// mas/no-literal-ui-text: no text written in the interface code (docs/UI_DESIGN.md, section 5, rule 8;
// wave 07, section 6.10). Every word the user reads comes from the translation files, through t().
//
// Refused, in JSX:
//   - text between tags that holds a letter:              <p>Saved</p>
//   - a string or template literal as a child:            <p>{'Saved'}</p>, <p>{`${n} items`}</p>
//   - the same in a visible attribute or a text prop:     title, aria-label, placeholder, alt, aria-*text,
//     and any prop named label, title, text, description, message, placeholder, hint, caption,
//     heading or ending with one of them (confirmLabel, emptyTitle…)
//   - through a conditional or a logical expression:      {ok ? 'Yes' : 'No'}, title={name || 'None'}
// Allowed: text without letters (·, —, /, 3), expressions (t('…'), a constant, a value from data).
// Switched on for apps/desktop/src/renderer/** except the development page (src/renderer/dev/) and the
// tests (eslint.config.js). Proved by tests/tooling/i18nRule.test.ts.

const LETTER = /\p{L}/u

/** Attributes the user sees or hears, whatever the element. */
const VISIBLE_ATTRIBUTES = new Set([
  'title',
  'alt',
  'placeholder',
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
])

/** Props of the project's components that carry text: `label`, `confirmLabel`, `emptyTitle`… */
const TEXT_PROP = /^(?:label|title|text|description|message|placeholder|hint|caption|heading)$/
const TEXT_PROP_SUFFIX = /[a-z0-9](?:Label|Title|Text|Description|Message|Placeholder|Hint|Caption|Heading)$/

/** DOM attributes whose name looks like a text prop but whose value is a keyword. */
const KEYWORD_ATTRIBUTES = new Set(['enterKeyHint'])

function isTextAttribute(name) {
  if (KEYWORD_ATTRIBUTES.has(name)) return false
  return VISIBLE_ATTRIBUTES.has(name) || TEXT_PROP.test(name) || TEXT_PROP_SUFFIX.test(name)
}

/** The literal pieces of an expression that would end up as text. */
function literalTexts(node) {
  if (node === null || node === undefined) return []
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' ? [{ node, text: node.value }] : []
    case 'TemplateLiteral':
      return node.quasis.map((quasi) => ({ node, text: quasi.value.cooked ?? quasi.value.raw }))
    case 'ConditionalExpression':
      return [...literalTexts(node.consequent), ...literalTexts(node.alternate)]
    case 'LogicalExpression':
      return [...literalTexts(node.left), ...literalTexts(node.right)]
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
      return literalTexts(node.expression)
    default:
      return []
  }
}

function attributeName(attribute) {
  const { name } = attribute
  return name.type === 'JSXNamespacedName' ? `${name.namespace.name}:${name.name.name}` : name.name
}

export default {
  meta: {
    type: 'problem',
    docs: { description: 'No literal text in the interface: every visible word comes from the translation files' },
    schema: [],
    messages: {
      text: 'Literal text "{{text}}" in JSX: put it in the translation files (src/renderer/i18n/locales/) and use t().',
      attribute:
        'Literal text "{{text}}" in the "{{name}}" attribute: put it in the translation files (src/renderer/i18n/locales/) and use t().',
    },
  },
  create(context) {
    const report = (node, messageId, text, name) => {
      const shown = text.trim().replace(/\s+/g, ' ')
      context.report({
        node,
        messageId,
        data: { text: shown.length > 40 ? `${shown.slice(0, 40)}…` : shown, name: name ?? '' },
      })
    }
    const check = (expression, messageId, name) => {
      for (const { node, text } of literalTexts(expression)) {
        if (LETTER.test(text)) {
          report(node, messageId, text, name)
          return
        }
      }
    }
    return {
      JSXText(node) {
        if (LETTER.test(node.value)) report(node, 'text', node.value)
      },
      JSXExpressionContainer(node) {
        if (node.parent?.type === 'JSXAttribute') return
        check(node.expression, 'text')
      },
      JSXAttribute(node) {
        if (node.value === null) return
        const name = attributeName(node)
        if (!isTextAttribute(name)) return
        if (node.value.type === 'Literal') check(node.value, 'attribute', name)
        else if (node.value.type === 'JSXExpressionContainer') check(node.value.expression, 'attribute', name)
      },
    }
  },
}
