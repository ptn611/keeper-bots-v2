import { assert } from 'chai';
import { BN, PositionDirection } from '@velocity-exchange/sdk';
import {
	updateTrailingWatermark,
	calculateTrailingStopPrice,
} from './trailingWatermark';

const P = new BN(1_000_000);

describe('trailing watermark (keeper-managed)', () => {
	it('short uses high watermark (max)', () => {
		assert.isTrue(
			updateTrailingWatermark(
				P,
				P.add(new BN(1000)),
				PositionDirection.SHORT
			).eq(P.add(new BN(1000)))
		);
		assert.isTrue(
			updateTrailingWatermark(
				P,
				P.sub(new BN(1000)),
				PositionDirection.SHORT
			).eq(P)
		);
	});

	it('long uses low watermark (min)', () => {
		assert.isTrue(
			updateTrailingWatermark(
				P,
				P.sub(new BN(1000)),
				PositionDirection.LONG
			).eq(P.sub(new BN(1000)))
		);
		assert.isTrue(
			updateTrailingWatermark(
				P,
				P.add(new BN(1000)),
				PositionDirection.LONG
			).eq(P)
		);
	});

	it('stop price ceil formula', () => {
		const stop = calculateTrailingStopPrice(
			P,
			new BN(100),
			PositionDirection.SHORT
		);
		assert.isTrue(stop.eq(P.sub(new BN(10_000))));
	});
});
