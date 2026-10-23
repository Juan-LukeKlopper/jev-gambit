/**
 * The DOM double itself.
 *
 * The double is a stand-in for the browser, not for the code under test, so
 * its own behaviour has to be right: a `data-` attribute read as a property
 * must write the attribute, a selector must find what a browser would find,
 * and the focus must move the way a browser moves it. These tests pin the
 * parts of the double the application relies on.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  descendants,
  FakeEvent,
  findAll,
  findAllByAttribute,
  findByAttribute,
  installFakeDom,
  type FakeDom,
} from './fake-dom.js';

let dom: FakeDom;

beforeEach(() => {
  dom = installFakeDom();
});

afterEach(() => {
  dom.restore();
});

describe('the document', () => {
  it('makes elements', () => {
    const element = dom.document.createElement('div');

    expect(element.tagName).toBe('DIV');
  });

  it('has one body, and it is the same one every time', () => {
    expect(dom.document.body).toBe(dom.document.body);
  });

  it('finds an element by its identifier', () => {
    const element = dom.document.createElement('div');
    element.id = 'the-one';
    dom.document.body.append(element);

    expect(dom.document.getElementById('the-one')).toBe(element);
  });

  it('finds nothing for an identifier it does not have', () => {
    expect(dom.document.getElementById('missing')).toBeNull();
  });
});

describe('the dataset', () => {
  it('reads a data attribute as a property', () => {
    const element = dom.document.createElement('div');
    element.setAttribute('data-piece', 'w-p');

    expect(element.dataset.piece).toBe('w-p');
  });

  it('writes a property as a data attribute', () => {
    const element = dom.document.createElement('div');

    element.dataset.piece = 'b-n';

    expect(element.getAttribute('data-piece')).toBe('b-n');
  });

  it('reports an absent attribute as absent', () => {
    const element = dom.document.createElement('div');

    expect(element.dataset.piece).toBeUndefined();
  });

  it('removes the attribute when the property is deleted', () => {
    const element = dom.document.createElement('div');
    element.dataset.check = 'white';

    delete element.dataset.check;

    expect(element.hasAttribute('data-check')).toBe(false);
  });

  it('knows which properties it has', () => {
    const element = dom.document.createElement('div');
    element.dataset.check = 'white';

    expect('check' in element.dataset).toBe(true);
    expect('other' in element.dataset).toBe(false);
  });

  it('lists the data attributes it has', () => {
    const element = dom.document.createElement('div');
    element.dataset.check = 'white';
    element.dataset.piece = 'w-p';
    element.setAttribute('id', 'cell');

    expect(Object.keys(element.dataset).sort()).toEqual(['check', 'piece']);
  });
});

describe('the selectors', () => {
  /** Builds a small tree. */
  function tree(): void {
    const root = dom.document.createElement('div');
    const list = dom.document.createElement('ul');
    const item = dom.document.createElement('li');
    item.setAttribute('data-kind', 'first');
    const other = dom.document.createElement('li');
    list.append(item, other);
    root.append(list);
    dom.document.body.append(root);
  }

  it('finds the first element with a tag name', () => {
    tree();

    expect(dom.document.body.querySelector('li')?.getAttribute('data-kind')).toBe('first');
  });

  it('finds every element with a tag name', () => {
    tree();

    expect(dom.document.body.querySelectorAll('li')).toHaveLength(2);
  });

  it('finds an element by an attribute it has', () => {
    tree();

    expect(dom.document.body.querySelector('[data-kind]')).not.toBeNull();
  });

  it('finds an element by the value of an attribute', () => {
    tree();

    expect(dom.document.body.querySelector('[data-kind="first"]')).not.toBeNull();
    expect(dom.document.body.querySelector('[data-kind="second"]')).toBeNull();
  });

  it('finds nothing when there is no such element', () => {
    tree();

    expect(dom.document.body.querySelector('table')).toBeNull();
  });
});

describe('the form properties', () => {
  it('keeps the value of an input in its attribute', () => {
    const input = dom.document.createElement('input');

    input.value = 'sk-visitor-key';

    expect(input.getAttribute('value')).toBe('sk-visitor-key');
    expect(input.value).toBe('sk-visitor-key');
  });

  it('reports no value for an input that has none', () => {
    expect(dom.document.createElement('input').value).toBe('');
  });

  it('carries the checked and required flags', () => {
    const input = dom.document.createElement('input');

    input.checked = true;
    input.required = true;
    input.tabIndex = 3;

    expect(input.checked).toBe(true);
    expect(input.required).toBe(true);
    expect(input.tabIndex).toBe(3);
  });
});

describe('the focus', () => {
  it('moves to the element that is focused', () => {
    const input = dom.document.createElement('input');

    input.focus();

    expect(dom.document.activeElement).toBe(input);
  });

  it('gives the focus back when the element is blurred', () => {
    const input = dom.document.createElement('input');
    input.focus();

    input.blur();

    expect(dom.document.activeElement).toBeNull();
  });

  it('does nothing when an element that is not focused is blurred', () => {
    const input = dom.document.createElement('input');
    const other = dom.document.createElement('input');
    other.focus();

    input.blur();

    expect(dom.document.activeElement).toBe(other);
  });
});

describe('the tree', () => {
  it('keeps a text node as a child', () => {
    const element = dom.document.createElement('div');

    element.append('hello');

    expect(element.textContent).toBe('hello');
    expect(descendants(element)).toHaveLength(1);
  });

  it('finds descendants by a predicate', () => {
    const element = dom.document.createElement('div');
    const child = dom.document.createElement('span');
    element.append(child);

    expect(findAll(element, (candidate) => candidate.tagName === 'SPAN')).toHaveLength(1);
  });

  it('finds a descendant by an attribute', () => {
    const element = dom.document.createElement('div');
    const child = dom.document.createElement('span');
    child.setAttribute('data-kind', 'first');
    element.append(child);

    expect(findByAttribute(element, 'data-kind')).toBe(child);
    expect(findAllByAttribute(element, 'data-kind', 'first')).toHaveLength(1);
  });
});

describe('the events', () => {
  it('says that the default was prevented', () => {
    const event = new FakeEvent({ type: 'click' });

    event.preventDefault();

    expect(event.defaultPrevented).toBe(true);
  });

  it('says that the propagation was stopped', () => {
    const event = new FakeEvent({ type: 'click' });

    event.stopPropagation();

    expect(event.propagationStopped).toBe(true);
  });

  it('turns Enter on a button into a click', () => {
    const button = dom.document.createElement('button');
    let clicked = 0;
    button.addEventListener('click', () => {
      clicked += 1;
    });

    button.dispatchEvent(new FakeEvent({ type: 'keydown', key: 'Enter' }));

    expect(clicked).toBe(1);
  });

  it('does not turn Enter on a disabled button into a click', () => {
    const button = dom.document.createElement('button');
    button.disabled = true;
    let clicked = 0;
    button.addEventListener('click', () => {
      clicked += 1;
    });

    button.dispatchEvent(new FakeEvent({ type: 'keydown', key: 'Enter' }));

    expect(clicked).toBe(0);
  });
});
