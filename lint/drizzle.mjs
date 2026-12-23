// Oxlint rules that catch a Drizzle delete or update with no .where().
// Replaces eslint-plugin-drizzle, which can't load with TypeScript 7.

function hasWhere(call) {
  let node = call;
  while (
    node.parent?.type === 'MemberExpression' &&
    node.parent.object === node &&
    node.parent.parent?.type === 'CallExpression' &&
    node.parent.parent.callee === node.parent
  ) {
    if (node.parent.property.name === 'where') return true;
    node = node.parent.parent;
  }
  return false;
}

function rule(matches, message) {
  return {
    meta: { type: 'problem', schema: [] },
    create(context) {
      return {
        CallExpression(node) {
          const { callee } = node;
          if (callee.type !== 'MemberExpression' || callee.computed) return;
          if (matches(callee) && !hasWhere(node)) {
            context.report({ node: callee, message });
          }
        },
      };
    },
  };
}

export default {
  meta: { name: 'drizzle' },
  rules: {
    'enforce-delete-with-where': rule(
      (callee) => callee.property.name === 'delete',
      'Without .where(...) this deletes every row in the table.'
    ),
    'enforce-update-with-where': rule(
      (callee) =>
        callee.property.name === 'set' &&
        callee.object.type === 'CallExpression' &&
        callee.object.callee.type === 'MemberExpression' &&
        callee.object.callee.property.name === 'update',
      'Without .where(...) this updates every row in the table.'
    ),
  },
};
