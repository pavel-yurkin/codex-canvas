import { graphDetours } from './graph-routing.js';

self.onmessage = ({ data }) => self.postMessage(graphDetours(data));
