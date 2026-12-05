// @ts-check
/**
 * kaplay — KAPLAY API misuse that compiles but breaks at runtime: anchors
 * that do not exist, Vec2 methods that do not exist, components that were
 * removed, objects read for state no component provides, out-of-bounds static
 * grid writes, temporal-dead-zone constants inside scenes. Each check names
 * the correct API in its hint. Walks every src/*.js module.
 */

function findCallArguments(source, callee) {
  const calls = [];
  const needle = `${callee}(`;
  let offset = 0;
  while ((offset = source.indexOf(needle, offset)) !== -1) {
    const args = [];
    let current = '';
    let depth = 1;
    let quote = '';
    let escaped = false;
    let index = offset + needle.length;
    for (; index < source.length; index += 1) {
      const char = source[index];
      if (quote) {
        current += char;
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === quote) quote = '';
        continue;
      }
      if (char === '"' || char === "'" || char === '`') {
        quote = char;
        current += char;
      } else if (char === '(' || char === '[' || char === '{') {
        depth += 1;
        current += char;
      } else if (char === ')' || char === ']' || char === '}') {
        depth -= 1;
        if (depth === 0) {
          args.push(current.trim());
          break;
        }
        current += char;
      } else if (char === ',' && depth === 1) {
        args.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    if (depth === 0) calls.push(args);
    offset = Math.max(index + 1, offset + needle.length);
  }
  return calls;
}

function splitTopLevelCommaSegments(source) {
  const segments = [];
  let start = 0;
  let quote = '';
  let escaped = false;
  let round = 0;
  let square = 0;
  let curly = 0;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '(') round += 1;
    else if (char === ')') round -= 1;
    else if (char === '[') square += 1;
    else if (char === ']') square -= 1;
    else if (char === '{') curly += 1;
    else if (char === '}') curly -= 1;
    else if (char === ',' && round === 0 && square === 0 && curly === 0) {
      segments.push(source.slice(start, index));
      start = index + 1;
    }
    if (round < 0 || square < 0 || curly < 0) return null;
  }
  if (quote || round !== 0 || square !== 0 || curly !== 0) return null;
  segments.push(source.slice(start));
  return segments;
}

function objectHasTopLevelKey(source, key) {
  const object = String(source || '').trim();
  if (!object.startsWith('{') || !object.endsWith('}')) return false;
  const properties = splitTopLevelCommaSegments(object.slice(1, -1));
  const keyPattern = new RegExp(`^\\s*(?:${key}|["']${key}["'])\\s*:`);
  return Boolean(properties?.some((property) => keyPattern.test(property)));
}

function topLevelObjectPropertyValue(source, key) {
  const object = String(source || '').trim();
  if (!object.startsWith('{') || !object.endsWith('}')) return null;
  const properties = splitTopLevelCommaSegments(object.slice(1, -1));
  if (!properties) return null;
  const keyPattern = new RegExp(`^\\s*(?:${key}|["']${key}["'])\\s*:\\s*([\\s\\S]+?)\\s*$`);
  const matches = properties
    .map((property) => property.match(keyPattern))
    .filter(Boolean);
  return matches.length === 1 ? matches[0][1] : null;
}

function hasInvalidKaplayConfigScale(source) {
  const configs = [
    ...findCallArguments(source, 'window.kaplay'),
    ...findCallArguments(source, 'kaplay'),
    ...findCallArguments(source, 'window.kaboom'),
    ...findCallArguments(source, 'kaboom'),
  ];
  return configs.some((args) => {
    const scale = topLevelObjectPropertyValue(args[0], 'scale');
    if (scale === null) return false;
    return /^(?:['"`]|true\b|false\b|null\b|\{|\[)/.test(scale.trim());
  });
}

function kaplayObjectComponents(source) {
  const maskedSource = maskJsTrivia(source);
  const objects = new Map();
  const assignment = /(?:^|[;{}\n])\s*(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$]*)\s*=\s*k\.add\s*\(/gm;
  for (const match of maskedSource.matchAll(assignment)) {
    const callStart = maskedSource.indexOf('k.add', match.index);
    if (callStart === -1) continue;
    const args = findCallArguments(source.slice(callStart), 'k.add')[0];
    const components = args?.[0]?.trim();
    if (!components?.startsWith('[') || !components.endsWith(']')) continue;
    const declarations = objects.get(match[1]) || [];
    declarations.push(components);
    objects.set(match[1], declarations);
  }
  return objects;
}

function hasKaplayDrawRectSizeOption(source) {
  const maskedSource = maskJsTrivia(source);
  return findCallArguments(maskedSource, 'k.drawRect').some((args) => (
    args.length === 1
      && objectHasTopLevelKey(args[0], 'size')
      && (!objectHasTopLevelKey(args[0], 'width') || !objectHasTopLevelKey(args[0], 'height'))
  ));
}

function kaplayComponentsDefineMethod(componentsSource, method) {
  const body = String(componentsSource || '').trim().slice(1, -1);
  const components = splitTopLevelCommaSegments(body);
  if (!components) return true;
  const methodPattern = new RegExp(`^\\s*(?:async\\s+)?(?:${method}|["']${method}["'])\\s*\\(`);
  return components.some((component) => {
    const object = component.trim();
    if (!object.startsWith('{') || !object.endsWith('}')) return false;
    if (objectHasTopLevelKey(object, method)) return true;
    const properties = splitTopLevelCommaSegments(object.slice(1, -1));
    return !properties || properties.some((property) => methodPattern.test(property));
  });
}

function kaplayShapeOwnsRadius(component) {
  const trimmed = String(component || '').trim();
  if (/^k\.circle\s*\(/.test(trimmed)) return true;
  if (!/^k\.rect\s*\(/.test(trimmed)) return false;
  const args = findCallArguments(trimmed, 'k.rect')[0];
  return Boolean(args?.some((arg) => objectHasTopLevelKey(arg, 'radius')));
}

function hasKaplayComponentRadiusCollision(componentsSource) {
  const trimmed = String(componentsSource || '').trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return false;
  const components = splitTopLevelCommaSegments(trimmed.slice(1, -1));
  if (!components) return false;
  if (!components.some(kaplayShapeOwnsRadius)) return false;
  return components.some((component) => objectHasTopLevelKey(component, 'radius'));
}

function maskJsTrivia(source) {
  let out = '';
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) {
      lineComment = char !== '\n';
      out += char === '\n' ? '\n' : ' ';
    } else if (blockComment) {
      if (char === '*' && next === '/') {
        out += '  ';
        index += 1;
        blockComment = false;
      } else {
        out += char === '\n' ? '\n' : ' ';
      }
    } else if (quote) {
      out += char === '\n' ? '\n' : ' ';
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
    } else if (char === '/' && next === '/') {
      out += '  ';
      index += 1;
      lineComment = true;
    } else if (char === '/' && next === '*') {
      out += '  ';
      index += 1;
      blockComment = true;
    } else if (char === '"' || char === "'" || char === '`') {
      out += ' ';
      quote = char;
    } else {
      out += char;
    }
  }
  return out;
}

function findKaplayConstantUsedBeforeDeclaration(source) {
  const maskedSource = maskJsTrivia(source);
  let offset = 0;
  while ((offset = maskedSource.indexOf('k.scene(', offset)) !== -1) {
    const arrow = maskedSource.indexOf('=>', offset);
    const open = arrow === -1 ? -1 : maskedSource.indexOf('{', arrow + 2);
    if (open === -1) break;
    let depth = 1;
    let close = -1;
    for (let index = open + 1; index < maskedSource.length; index += 1) {
      const char = maskedSource[index];
      if (char === '{') {
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          close = index;
          break;
        }
      }
    }
    if (close === -1) break;
    const callback = maskedSource.slice(open + 1, close);
    for (const declaration of callback.matchAll(
      /\b(?:const|let)\s+([A-Z][A-Z0-9_]*)\s*=\s*(?:-?\d+(?:\.\d+)?|true|false|null)\s*;?/g,
    )) {
      const name = declaration[1];
      const before = callback.slice(0, declaration.index);
      if (new RegExp(`\\b${name}\\b`).test(before)) return name;
    }
    offset = close + 1;
  }
  return null;
}

function findStaticGridWriteOutOfBounds(source) {
  const maskedSource = maskJsTrivia(source);
  const declarations = maskedSource.matchAll(
    /\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*empty\(\s*(\d+)\s*,\s*(\d+)\s*\)\s*;?/g,
  );
  for (const declaration of declarations) {
    const variable = declaration[1];
    const rows = Number(declaration[2]);
    const cols = Number(declaration[3]);
    const stack = [];
    for (let index = 0; index < declaration.index; index += 1) {
      if (maskedSource[index] === '{') stack.push(index);
      else if (maskedSource[index] === '}') stack.pop();
    }
    const blockOpen = stack.at(-1);
    if (blockOpen === undefined) continue;
    let depth = 1;
    let blockClose = -1;
    for (let index = blockOpen + 1; index < maskedSource.length; index += 1) {
      if (maskedSource[index] === '{') depth += 1;
      else if (maskedSource[index] === '}') {
        depth -= 1;
        if (depth === 0) {
          blockClose = index;
          break;
        }
      }
    }
    if (blockClose === -1) continue;
    const escaped = variable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const block = maskedSource.slice(declaration.index, blockClose);
    const writes = block.matchAll(
      new RegExp(`\\b${escaped}\\s*\\[\\s*(\\d+)\\s*\\]\\s*\\[\\s*(\\d+)\\s*\\]\\s*=`, 'g'),
    );
    for (const write of writes) {
      const row = Number(write[1]);
      const col = Number(write[2]);
      if (row < rows && col < cols) continue;
      return { variable, rows, cols, row, col };
    }
  }
  return null;
}

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function kaplay(ctx) {
  const validAnchors = new Set([
    'topleft', 'top', 'topright',
    'left', 'center', 'right',
    'botleft', 'bot', 'botright',
  ]);
  for (const file of ctx.walk('src').filter((entry) => entry.endsWith('.js'))) {
    const source = ctx.read(file);
    const maskedSource = maskJsTrivia(source);
    if (hasInvalidKaplayConfigScale(source)) {
      ctx.error(
        'invalid-kaplay-config-scale',
        'The top-level KAPLAY scale option must be a number, not a string or other nonnumeric literal.',
        file,
        'For a fixed logical width and height, replace scale: "fit" with letterbox: true, or omit width, height, and scale so the canvas follows its container.',
      );
    }
    for (const match of source.matchAll(/\bk\.anchor\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      if (validAnchors.has(match[1])) continue;
      ctx.error(
        'invalid-kaplay-anchor',
        `KAPLAY does not support anchor "${match[1]}".`,
        file,
        'Use left/right instead of CSS-style start/end, or another documented KAPLAY anchor.',
      );
    }

    const vec2Variables = new Set(
      [...source.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:k\.)?vec2\s*\(/g)]
        .map((match) => match[1]),
    );
    const invalidVec2Rotate =
      /(?:\b(?:k\.)?vec2\s*\([^;\n]*?\)|\b(?:p|pt|point|vertex|vec|vector|offset|dir|direction)\b)\s*\.\s*rotate\s*\(/g;
    const invalidMatches = [...source.matchAll(invalidVec2Rotate)];
    for (const variable of vec2Variables) {
      const escaped = variable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      invalidMatches.push(...source.matchAll(new RegExp(`\\b${escaped}\\s*\\.\\s*rotate\\s*\\(`, 'g')));
    }
    if (invalidMatches.length > 0) {
      ctx.error(
        'invalid-kaplay-vec2-rotate',
        'KAPLAY Vec2 values do not expose an instance rotate() method.',
        file,
        'Use k.Vec2.fromAngle(degrees), or rotate an existing vector with Math.cos/Math.sin. k.rotate(angle) is only an object component.',
      );
    }
    if (/\bk\.(?:push|pop)\s*\(/.test(source)) {
      ctx.error(
        'invalid-kaplay-transform-stack',
        'KAPLAY does not expose k.push() or k.pop() drawing transforms.',
        file,
        'Use k.pushTransform(), k.pushTranslate(...), and k.popTransform().',
      );
    }
    if (/\bk\.draw\s*\(/.test(source)) {
      ctx.error(
        'invalid-kaplay-draw-component',
        'KAPLAY does not expose a k.draw(callback) component.',
        file,
        'Add a custom component object such as { draw() { k.drawLine(...); } } to the k.add([...]) array.',
      );
    }
    if (/\bk\.solid\s*\(/.test(source)) {
      ctx.error(
        'invalid-kaplay-solid-component',
        'KAPLAY does not expose k.solid().',
        file,
        'Use k.area() with k.body({ isStatic: true }) for static collision geometry, or k.body() for a dynamic object.',
      );
    }
    if (hasKaplayDrawRectSizeOption(source)) {
      ctx.error(
        'invalid-kaplay-draw-rect-size',
        'KAPLAY drawRect() options require width and height; the size option is unsupported.',
        file,
        'Replace size: k.vec2(width, height) with width and height properties in every affected drawRect() call.',
      );
    }
    const kaplayObjects = kaplayObjectComponents(source);
    for (const [objectName, declarations] of kaplayObjects) {
      if (declarations.length !== 1) continue;
      const components = declarations[0];
      const escaped = objectName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (
        !kaplayComponentsDefineMethod(components, 'isTouching')
        && new RegExp(`\\b${escaped}\\s*\\.\\s*isTouching\\s*\\(`).test(maskedSource)
      ) {
        ctx.error(
          'invalid-kaplay-is-touching',
          `KAPLAY game object ${objectName} does not expose isTouching().`,
          file,
          'Use object.onCollide(tag, (_other, collision) => ...) and collision.isLeft()/isRight() for wall contacts.',
        );
      }
      if (
        /\bk\.body\s*\(/.test(components)
        && !kaplayComponentsDefineMethod(components, 'isGround')
        && new RegExp(`\\b${escaped}\\s*\\.\\s*isGround\\s*\\(`).test(maskedSource)
      ) {
        ctx.error(
          'invalid-kaplay-is-ground',
          `KAPLAY body ${objectName} does not expose isGround().`,
          file,
          'Use object.isGrounded().',
        );
      }
      if (
        !kaplayComponentsDefineMethod(components, 'follow')
        && new RegExp(`\\b${escaped}\\s*\\.\\s*follow\\s*\\(`).test(maskedSource)
      ) {
        ctx.error(
          'invalid-kaplay-follow-call',
          `KAPLAY game object ${objectName} does not expose follow().`,
          file,
          'Use k.setCamPos()/k.getCamPos() for camera movement, or add k.follow(target) as a component instead of calling object.follow().',
        );
      }
    }
    const tdzConstant = findKaplayConstantUsedBeforeDeclaration(source);
    if (tdzConstant) {
      ctx.error(
        'kaplay-constant-used-before-declaration',
        `${tdzConstant} is read before its block-scoped declaration and will throw at runtime.`,
        file,
        `Move the ${tdzConstant} declaration above the first state initializer or callback that reads it.`,
      );
    }
    const invalidGridWrite = findStaticGridWriteOutOfBounds(source);
    if (invalidGridWrite) {
      const { variable, rows, cols, row, col } = invalidGridWrite;
      ctx.error(
        'kaplay-grid-index-out-of-bounds',
        `${variable}[${row}][${col}] writes outside empty(${rows}, ${cols}) and will throw at runtime.`,
        file,
        `empty(rows, cols) creates ${rows} rows indexed 0-${rows - 1} and ${cols} columns indexed 0-${cols - 1}. Keep every write row-major or correct the declared dimensions.`,
      );
    }
    const invalidObjectPointerHandler = source.match(
      /\.on(?:Leave|Unhover|MouseDown)\s*\(/,
    );
    if (invalidObjectPointerHandler) {
      ctx.error(
        'invalid-kaplay-object-pointer-handler',
        `KAPLAY game objects do not expose ${invalidObjectPointerHandler[0].replace(/\s*\($/, '')}().`,
        file,
        'Use object.onHover(), object.onHoverEnd(), or object.onClick(). Use k.onMouseDown() only for a global mouse handler.',
      );
    }
    for (const handler of source.matchAll(/\b([A-Za-z_$][\w$]*)\.onClick\s*\(/g)) {
      const objectName = handler[1];
      const escaped = objectName.replace(/[$]/g, '\\$&');
      const declarations = [...source.matchAll(new RegExp(
        `(?:const|let)\\s+${escaped}\\s*=\\s*k\\.add\\(\\[\\s*([\\s\\S]*?)\\]\\s*\\)\\s*;`,
        'g',
      ))].filter((declaration) => declaration.index < handler.index);
      const declaration = declarations.at(-1);
      if (!declaration || /\bk\.area\s*\(/.test(declaration[1])) continue;
      ctx.error(
        'kaplay-click-without-area',
        `${objectName}.onClick() requires k.area() in the same object's component array.`,
        file,
        'Add k.area() alongside the object shape so KAPLAY installs pointer handlers.',
      );
    }
    const reportedScaleObjects = new Set();
    for (const scaleUse of source.matchAll(/\b([A-Za-z_$][\w$]*)\.scale(?:\s*\?\.|\s*\.|\s*=|To\s*\(|By\s*\()/g)) {
      const objectName = scaleUse[1];
      if (reportedScaleObjects.has(objectName)) continue;
      const escaped = objectName.replace(/[$]/g, '\\$&');
      const declarations = [...source.matchAll(new RegExp(
        `(?:const|let)\\s+${escaped}\\s*=\\s*k\\.add\\(\\[\\s*([\\s\\S]*?)\\]\\s*\\)\\s*;`,
        'g',
      ))].filter((declaration) => declaration.index < scaleUse.index);
      const declaration = declarations.at(-1);
      if (!declaration || /\bk\.scale\s*\(/.test(declaration[1])) continue;
      reportedScaleObjects.add(objectName);
      ctx.error(
        'kaplay-scale-without-component',
        `${objectName}.scale is used without k.scale(...) in the same object's component array.`,
        file,
        'Add k.scale(1) to that k.add([...]) array before reading or animating object.scale.',
      );
    }
    const reportedAngleObjects = new Set();
    for (const angleUse of source.matchAll(/\b([A-Za-z_$][\w$]*)\.angle(?:\s*\?\.|\s*\.|\s*=)/g)) {
      const objectName = angleUse[1];
      if (reportedAngleObjects.has(objectName)) continue;
      const escaped = objectName.replace(/[$]/g, '\\$&');
      const declarations = [...source.matchAll(new RegExp(
        `(?:const|let)\\s+${escaped}\\s*=\\s*k\\.add\\(\\[\\s*([\\s\\S]*?)\\]\\s*\\)\\s*;`,
        'g',
      ))].filter((declaration) => declaration.index < angleUse.index);
      const declaration = declarations.at(-1);
      if (!declaration || /\bk\.rotate\s*\(/.test(declaration[1])) continue;
      reportedAngleObjects.add(objectName);
      ctx.error(
        'kaplay-angle-without-component',
        `${objectName}.angle is used without k.rotate(...) in the same object's component array.`,
        file,
        'Add k.rotate(0) to that k.add([...]) array before reading or animating object.angle.',
      );
    }
    if (/\b[A-Za-z_$][\w$]*\s*\.\s*scale\s*=\s*-?(?:\d+(?:\.\d*)?|\.\d+)\b/.test(maskedSource)) {
      ctx.error(
        'invalid-kaplay-scalar-scale-assignment',
        'A KAPLAY object scale is a vector and cannot be assigned a number.',
        file,
        'Use object.scaleTo(number) or object.scaleBy(number) for scalar scaling.',
      );
    }
    if (/\.\s*(?:x|y)\s*\.\s*lerp\s*\(/.test(maskedSource)) {
      ctx.error(
        'invalid-kaplay-scalar-lerp',
        'KAPLAY scalar coordinates are numbers and do not expose an instance lerp() method.',
        file,
        'Use k.lerp(currentCoordinate, targetCoordinate, t).',
      );
    }
    if (/\b[A-Za-z_$][\w$]*\s*\.\s*visible\s*=/.test(maskedSource)) {
      ctx.error(
        'invalid-kaplay-visible-property',
        'KAPLAY game objects do not expose a reactive visible property.',
        file,
        'Set object.hidden = true to hide it and object.hidden = false to show it.',
      );
    }
    if (/\bk\s*\.\s*hidden\s*=/.test(maskedSource)) {
      ctx.error(
        'invalid-kaplay-hidden-component-assignment',
        'k.hidden = ... evaluates to a boolean and cannot be used as a KAPLAY component.',
        file,
        'Create the object without k.hidden in its component array, then set object.hidden = true after k.add(...) returns.',
      );
    }
    const invalidTween = findCallArguments(source, 'k.tween').find(
      (args) => args.length < 4 || args[3].startsWith('{'),
    );
    if (invalidTween) {
      ctx.error(
        'invalid-kaplay-tween-callback',
        'k.tween() requires a setter callback as its fourth argument.',
        file,
        'Use k.tween(from, to, seconds, (value) => { object.opacity = value; }, k.easings.easeOutQuad). Use k.wait() for a delay; the fourth argument is not an options object.',
      );
    }
    const duplicateSizedComponents = findCallArguments(source, 'k.add').find(
      (args) => args[0]?.startsWith('[') && /\bk\.rect\s*\(/.test(args[0]) && /\bk\.text\s*\(/.test(args[0]),
    );
    if (duplicateSizedComponents) {
      ctx.error(
        'conflicting-kaplay-sized-components',
        'k.rect() and k.text() cannot be components of the same KAPLAY object.',
        file,
        'Add the rectangle background and text label as separate objects at the same position; both components define width and height.',
      );
    }
    const duplicateComponentRadius = findCallArguments(source, 'k.add').find(
      (args) => hasKaplayComponentRadiusCollision(args[0]),
    );
    if (duplicateComponentRadius) {
      ctx.error(
        'conflicting-kaplay-component-radius',
        'A KAPLAY shape component and a plain custom component cannot both define radius on the same object.',
        file,
        'Remove only the custom object radius key. Keep k.circle() or the k.rect radius option and unrelated custom keys such as outline or draw.',
      );
    }
    const fadingLifespanWithoutOpacity = findCallArguments(source, 'k.add').find((args) => {
      const components = args[0] || '';
      return components.startsWith('[')
        && /\bk\.lifespan\s*\([^)]*\{[\s\S]*?\bfade\s*:/.test(components)
        && !/\bk\.opacity\s*\(/.test(components);
    });
    if (fadingLifespanWithoutOpacity) {
      ctx.error(
        'kaplay-fading-lifespan-without-opacity',
        'A KAPLAY object with a fading lifespan must also include k.opacity(...).',
        file,
        'Add k.opacity(1) to the same k.add([...]) component array as k.lifespan(..., { fade: ... }).',
      );
    }
    const areaWithoutShape = findCallArguments(source, 'k.add').find((args) => {
      const components = args[0] || '';
      return components.startsWith('[')
        && /\bk\.area\s*\(/.test(components)
        && !/\bk\.(?:rect|circle|polygon|text|sprite)\s*\(/.test(components);
    });
    if (areaWithoutShape) {
      ctx.error(
        'kaplay-area-without-shape',
        'A KAPLAY object with k.area() must also include a shape component.',
        file,
        'Add k.rect(), k.circle(), k.polygon(), k.text(), or k.sprite() to the same component array so KAPLAY can derive collision geometry.',
      );
    }
  }
}
