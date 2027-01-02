import { assert } from 'chai';
import {
	BN,
	MarketType,
	PositionDirection,
	PublicKey,
} from '@velocity-exchange/sdk';
import { TransactionInstruction } from '@solana/web3.js';
import { TriggerBot } from './trigger';
import { TriggerConfig } from '../config';

const WM_USER = PublicKey.default.toBase58();
const ORDER_ID = 42;
const WM_KEY = `${WM_USER}-${ORDER_ID}`;
const MESSAGE = 'deadbeefcafe';

function makeBot(overrides: Partial<TriggerConfig> = {}) {
	const calls: Array<{ method: string; args: any[] }> = [];

	const userAccount = { openOrders: 0 };
	const user = {
		getActivePerpPositions: () => [],
		getActiveSpotPositions: () => [],
		getUserAccount: () => userAccount,
		getOrder: () => undefined,
	};

	const order = {
		marketIndex: 0,
		orderId: ORDER_ID,
		direction: PositionDirection.LONG,
	};

	const node = {
		userAccount: PublicKey.default,
		order,
		haveTrigger: false,
	};

	const dlob = {
		findTrailingStopNodesToFire: () => [{ node }],
	};

	const dummyIx = () =>
		new TransactionInstruction({
			programId: PublicKey.default,
			keys: [],
			data: Buffer.from('dummy'),
		});
	const driftClient: any = {
		connection: {
			simulateTransaction: async () => ({
				value: { err: null, logs: [], unitsConsumed: 100_000 },
				context: { slot: 1 },
			}),
		},
		wallet: { publicKey: PublicKey.default },
		txSender: { getSuggestedPriorityFeeMultiplier: () => 1 },
		getStateAccount: () => ({}),
		getOracleDataForPerpMarket: () => ({ price: new BN(100) }),
		getOracleDataForSpotMarket: () => ({ price: new BN(100) }),
		executeTrailingStopOrder: async (...args: any[]) => {
			calls.push({ method: 'executeTrailingStopOrder', args });
			return [dummyIx(), dummyIx()];
		},
		fireTrailingStopOrder: async (...args: any[]) => {
			calls.push({ method: 'fireTrailingStopOrder', args });
			return dummyIx();
		},
		getPostPythLazerOracleUpdateIxs: async () => [],
	};

	const slotSubscriber: any = { getSlot: () => 100 };
	const blockhashSubscriber: any = {
		getLatestBlockhash: () => ({
			blockhash: '11111111111111111111111111111111',
		}),
	};
	const userMap: any = {
		mustGet: async () => user,
		sync: async () => undefined,
	};
	const priorityFeeSubscriber: any = {
		updateAddresses: () => undefined,
		getCustomStrategyResult: () => 1,
	};

	const config: TriggerConfig = {
		botId: 'test-trigger',
		dryRun: true,
		...overrides,
	};

	const bot = new TriggerBot(
		driftClient,
		slotSubscriber,
		blockhashSubscriber,
		userMap,
		{ trigger: () => undefined } as any,
		config,
		{} as any,
		priorityFeeSubscriber
	);
	(bot as any).dlobSubscriber = { getDLOB: () => dlob };
	return { bot, calls, user, userAccount };
}

describe('trailing watermark config path', () => {
	it('uses message proof when configured', async () => {
		const { bot, calls, userAccount } = makeBot({
			trailingWatermarkMessages: { [WM_KEY]: MESSAGE },
		});
		await (bot as any).tryFireTrailingForMarket(
			{ marketIndex: 0 },
			MarketType.PERP
		);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].method, 'executeTrailingStopOrder');
		assert.equal(calls[0].args[0].toBase58(), WM_USER);
		assert.equal(calls[0].args[1], userAccount);
		assert.equal(calls[0].args[3], MESSAGE);
	});

	it('uses oracle account proof when configured', async () => {
		const oracle = new PublicKey('11111111111111111111111111111111');
		const { bot, calls } = makeBot({
			trailingWatermarkOracles: { [WM_KEY]: oracle.toBase58() },
		});
		await (bot as any).tryFireTrailingForMarket(
			{ marketIndex: 0 },
			MarketType.PERP
		);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].method, 'fireTrailingStopOrder');
		assert.isTrue(calls[0].args[3].equals(oracle));
	});

	it('prefers message when both configured', async () => {
		const oracle = new PublicKey('SysvarRent111111111111111111111111111111111');
		const { bot, calls } = makeBot({
			trailingWatermarkMessages: { [WM_KEY]: MESSAGE },
			trailingWatermarkOracles: { [WM_KEY]: oracle.toBase58() },
		});
		await (bot as any).tryFireTrailingForMarket(
			{ marketIndex: 0 },
			MarketType.PERP
		);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].method, 'executeTrailingStopOrder');
	});

	it('auto-captures PythLazer message at the watermark extreme', async () => {
		const { bot, calls } = makeBot({});
		(bot as any).updateOracleWithTrigger = true;
		(bot as any).marketIdToMultiplier.set('perp-0', 1);
		(bot as any).pythLazerClient = {
			getLatestPriceMessageForMarketIndex: async () => MESSAGE,
			getPriceFeedIdsFromMarketIndex: () => [1],
		};
		await (bot as any).tryFireTrailingForMarket(
			{ marketIndex: 0 },
			MarketType.PERP
		);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].method, 'executeTrailingStopOrder');
		assert.equal(calls[0].args[3], MESSAGE);

		// Giá mới (120) không phải đáy mới (LONG lấy min=100) ⇒ vẫn dùng message
		// đã chụp tại cực trị, không phải message mới nhất của stream.
		(bot as any).pythLazerClient.getLatestPriceMessageForMarketIndex =
			async () => 'cafebabe';
		(bot as any).driftClient.getOracleDataForPerpMarket = () => ({
			price: new BN(120),
		});
		await (bot as any).tryFireTrailingForMarket(
			{ marketIndex: 0 },
			MarketType.PERP
		);
		assert.equal(calls.length, 2);
		assert.equal(calls[1].args[3], MESSAGE);
	});

	it('skips safely when neither proof is configured', async () => {
		const { bot, calls } = makeBot({});
		let threw = false;
		try {
			await (bot as any).tryFireTrailingForMarket(
				{ marketIndex: 0 },
				MarketType.PERP
			);
		} catch (e) {
			threw = true;
		}
		assert.isFalse(threw);
		assert.equal(calls.length, 0);
	});
});
