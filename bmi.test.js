'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function element(id = '') {
    return {
        id,
        value: '',
        textContent: '',
        hidden: true,
        checked: false,
        children: [],
        style: { setProperty(name, value) { this[name] = value; } },
        setAttribute(name, value) { this[name] = value; },
        removeAttribute(name) { delete this[name]; },
        addEventListener() {},
        focus() {},
        replaceChildren() { this.children = []; },
        append(...items) { this.children.push(...items); }
    };
}

function ladeApp() {
    const elemente = new Map();
    const radios = [Object.assign(element('radioMetric'), { value: 'metrisch', checked: true }),
                    Object.assign(element('radioImperial'), { value: 'imperial', checked: false })];
    const document = {
        getElementById(id) {
            if (!elemente.has(id)) elemente.set(id, element(id));
            return elemente.get(id);
        },
        querySelectorAll() { return radios; },
        createElement(tag) { return element(tag); }
    };
    const context = {
        document,
        location: { search: '', href: 'file:///workspaces/BMI/index.html' },
        localStorage: { getItem: () => null, setItem() {} },
        history: { replaceState() {} },
        navigator: {},
        URLSearchParams,
        Date,
        Math,
        Number,
        String,
        Object,
        JSON
    };
    vm.runInNewContext(script + `
        globalThis.__bmi = {
            parseZahl, berechneBmi, kategorieFuer, formatiereZahl, skalenPosition,
            kgNachLb, lbNachKg, cmNachFussZoll, fussZollNachCm, whtrKategorie,
            validiereUndLese, zeigeErgebnis, KATEGORIEN
        };
        globalThis.__setEinheit = wert => { einheit = wert; };
    `, context);
    return { app: context.__bmi, setEinheit: context.__setEinheit, el: id => document.getElementById(id) };
}

test('parseZahl akzeptiert Punkt und Komma, lehnt leere/ungültige Werte ab', () => {
    const { app } = ladeApp();
    assert.equal(app.parseZahl('70,5'), 70.5);
    assert.equal(app.parseZahl(' 70.5 '), 70.5);
    assert.ok(Number.isNaN(app.parseZahl('')));
    assert.ok(Number.isNaN(app.parseZahl('abc')));
});

test('berechneBmi rechnet korrekt', () => {
    const { app } = ladeApp();
    assert.ok(Math.abs(app.berechneBmi(70, 175) - 22.857142857) < 1e-6);
    assert.equal(app.formatiereZahl(app.berechneBmi(70, 175)), '22,86');
});

test('kategorieFuer deckt alle WHO-Grenzen lückenlos ab', () => {
    const { app } = ladeApp();
    const faelle = [
        [10, 'Untergewicht'], [18.49, 'Untergewicht'],
        [18.5, 'Normalgewicht'], [24.999, 'Normalgewicht'],
        [25, 'Übergewicht'], [29.999, 'Übergewicht'],
        [30, 'Adipositas Grad I'], [34.999, 'Adipositas Grad I'],
        [35, 'Adipositas Grad II'], [39.999, 'Adipositas Grad II'],
        [40, 'Adipositas Grad III'], [60, 'Adipositas Grad III']
    ];
    for (const [bmi, erwartet] of faelle) {
        assert.equal(app.kategorieFuer(bmi), erwartet, `BMI ${bmi}`);
    }
});

test('skalenPosition begrenzt die Markerposition auf 0–100 %', () => {
    const { app } = ladeApp();
    assert.equal(app.skalenPosition(15), 0);
    assert.equal(app.skalenPosition(30), 50);
    assert.equal(app.skalenPosition(45), 100);
    assert.equal(app.skalenPosition(5), 0);
    assert.equal(app.skalenPosition(80), 100);
});

test('Einheitenumrechnung ist näherungsweise umkehrbar', () => {
    const { app } = ladeApp();
    assert.ok(Math.abs(app.kgNachLb(70) - 154.32358) < 1e-4);
    assert.ok(Math.abs(app.lbNachKg(app.kgNachLb(70)) - 70) < 1e-9);
    const { fuss, zoll } = app.cmNachFussZoll(175);
    assert.equal(fuss, 5);
    assert.ok(Math.abs(app.fussZollNachCm(fuss, zoll) - 175) < 0.1);
});

test('whtrKategorie nutzt die Grenzen 0,50 und 0,60', () => {
    const { app } = ladeApp();
    assert.match(app.whtrKategorie(0.49), /eher günstig/);
    assert.match(app.whtrKategorie(0.5), /erhöhtes Risiko/);
    assert.match(app.whtrKategorie(0.6), /deutlich erhöhtes Risiko/);
});

test('Validierung weist leere, null, negative und über große Werte zurück', () => {
    const { app, setEinheit, el } = ladeApp();
    setEinheit('metrisch');

    el('gewicht').value = '';
    el('groesse').value = '175';
    assert.match(app.validiereUndLese().fehler, /Gewicht/);

    el('gewicht').value = '0';
    assert.match(app.validiereUndLese().fehler, /Gewicht/);

    el('gewicht').value = '-5';
    assert.match(app.validiereUndLese().fehler, /Gewicht/);

    el('gewicht').value = '501';
    assert.match(app.validiereUndLese().fehler, /Gewicht/);

    el('gewicht').value = '70';
    el('groesse').value = '0';
    assert.match(app.validiereUndLese().fehler, /Größe/);

    el('groesse').value = '175';
    el('taille').value = '10';
    assert.match(app.validiereUndLese().fehler, /Taillenweite/);

    el('taille').value = '';
    const daten = app.validiereUndLese();
    assert.equal(daten.fehler, undefined);
    assert.ok(Math.abs(daten.gewichtKg - 70) < 1e-9);
    assert.equal(daten.groesseCm, 175);
});

test('Validierung und Umrechnung funktionieren auch im imperialen Modus', () => {
    const { app, setEinheit, el } = ladeApp();
    setEinheit('imperial');

    el('gewichtLb').value = '154,3';
    el('fuss').value = '5';
    el('zoll').value = '9';
    el('tailleIn').value = '33,5';
    const daten = app.validiereUndLese();
    assert.equal(daten.fehler, undefined);
    assert.ok(Math.abs(daten.gewichtKg - 70) < 0.1);
    assert.ok(Math.abs(daten.groesseCm - 175.26) < 0.1);
    assert.ok(Math.abs(daten.tailleCm - 85.09) < 0.1);

    el('zoll').value = '12';
    assert.match(app.validiereUndLese().fehler, /Größe/);
});

test('CSP-Hashes stimmen mit Style und Skript überein, keine Inline-Handler', () => {
    const csp = html.match(/<meta http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
    assert.ok(csp, 'CSP-Meta fehlt');
    const hash = text => 'sha256-' + crypto.createHash('sha256').update(text, 'utf8').digest('base64');
    assert.match(csp[1], new RegExp(hash(style).replace(/[+/=]/g, '\\$&')));
    assert.match(csp[1], new RegExp(hash(script).replace(/[+/=]/g, '\\$&')));
    assert.doesNotMatch(html, /\son\w+="/i, 'Inline-Eventhandler gefunden');
    assert.doesNotMatch(html, /<[^>]*\sstyle="/i, 'Inline-Style-Attribut gefunden');
});
